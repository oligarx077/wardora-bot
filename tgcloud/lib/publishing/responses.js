// Автоответы. Сообщения ботов не обрабатываются — это исключает циклы между ботами.
import { cache } from 'sdk';
import { all, one, run, parse, sql } from '../utilities/sqlx.js';
import { now, local } from '../utilities/time.js';
import { parseButtons } from '../utilities/text.js';
import { mod, getCommunity } from '../core/community.js';
import { limitOf } from '../core/registry.js';
import { AppError } from '../core/errors.js';
import { send, sendMedia, canSendKind } from '../core/telegram.js';
import { scheduleDelete } from '../moderation/sanctions.js';
import { skeleton, matchPhrase } from '../moderation/normalize.js';

export const TRIGGERS = ['exact', 'contains', 'prefix', 'command', 'button'];
const key = (id) => `rsp:${id}`;
const RESERVED = ['ban', 'unban', 'kick', 'mute', 'unmute', 'warn', 'unwarn', 'warns', 'resetwarns', 'del', 'purge', 'info', 'report', 'rules', 'pin', 'unpin', 'lock', 'unlock', 'settings', 'stats', 'help', 'start', 'adpermit'];

export async function listResponses(chatId) {
  const rows = await all(sql`SELECT * FROM auto_responses WHERE chat_id = ${chatId} ORDER BY id`);
  return rows.map((r) => ({ id: r.id, trigger: r.trigger, pattern: r.pattern, text: r.text ?? '', media: parse(r.media), buttons: r.buttons ?? '', cooldown: r.cooldown, deleteAfter: r.delete_after, hourFrom: r.hour_from, hourTo: r.hour_to, enabled: !!r.enabled }));
}
export async function saveResponse(chatId, x) {
  const bad = (code = 'bad_value') => { throw new AppError(code); };
  let pattern = String(x.pattern ?? '').trim().toLowerCase();
  if (!TRIGGERS.includes(x.trigger) || pattern.length < 1 || pattern.length > 100) bad();
  if (x.trigger === 'command') { pattern = pattern.replace(/^\//, ''); if (!/^[a-z0-9_]{1,32}$/.test(pattern)) bad('bad_command'); if (RESERVED.includes(pattern)) bad('reserved_command'); }
  if (x.trigger === 'button') { pattern = pattern.replace(/^#/, ''); if (!/^[a-zа-яёўқғҳ\d_-]{1,28}$/i.test(pattern)) bad('bad_command'); }
  if (['contains', 'prefix'].includes(x.trigger) && !skeleton(pattern).trim()) bad();
  const text = String(x.text ?? ''); const media = x.media ? { kind: x.media.kind, file_id: x.media.file_id } : null;
  if (!text.trim() && !media) bad('post_empty');
  if (text.length > 3500 || (media && (!canSendKind(media.kind) || typeof media.file_id !== 'string'))) bad();
  const buttons = String(x.buttons ?? ''); if (parseButtons(buttons).errors.length) bad('bad_buttons');
  const int = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : bad());
  const cooldown = int(x.cooldown ?? 10, 0, 86400); const del = int(x.deleteAfter ?? 0, 0, 169200);
  const hf = x.hourFrom === null || x.hourFrom === undefined ? null : int(x.hourFrom, 0, 23); const ht = hf === null ? null : int(x.hourTo ?? 0, 0, 23);
  const c = await getCommunity(chatId);
  if (x.id) {
    const r = await run(sql`UPDATE OR IGNORE auto_responses SET trigger = ${x.trigger}, pattern = ${pattern}, text = ${text}, media = ${media ? JSON.stringify(media) : null}, buttons = ${buttons}, cooldown = ${cooldown},
      delete_after = ${del}, hour_from = ${hf}, hour_to = ${ht}, enabled = ${x.enabled === false ? 0 : 1} WHERE id = ${x.id} AND chat_id = ${chatId}`);
    if (!r.rowsAffected) bad('duplicate');
  } else {
    if ((await one(sql`SELECT count(*) AS n FROM auto_responses WHERE chat_id = ${chatId}`)).n >= limitOf(c.plan, 'responses')) bad('limit');
    const r = await run(sql`INSERT INTO auto_responses (chat_id, trigger, pattern, text, media, buttons, cooldown, delete_after, hour_from, hour_to, enabled, created_at)
      VALUES (${chatId}, ${x.trigger}, ${pattern}, ${text}, ${media ? JSON.stringify(media) : null}, ${buttons}, ${cooldown}, ${del}, ${hf}, ${ht}, 1, ${now()}) ON CONFLICT(chat_id, trigger, pattern) DO NOTHING RETURNING id`);
    if (!r.rows.length) bad('duplicate');
  }
  await cache.delete(key(chatId)).catch(() => {});
}
export async function deleteResponse(chatId, id) { await run(sql`DELETE FROM auto_responses WHERE id = ${id} AND chat_id = ${chatId}`); await cache.delete(key(chatId)).catch(() => {}); }

async function active(chatId) {
  const hit = await cache.get(key(chatId)).catch(() => null);
  if (hit) return hit;
  const rows = (await listResponses(chatId)).filter((r) => r.enabled);
  await cache.set(key(chatId), rows, { ttl: 60 }).catch(() => {});
  return rows;
}
const inHours = (r, tz) => { if (r.hourFrom === null) return true; const h = local(now(), tz).h; return r.hourFrom <= r.hourTo ? h >= r.hourFrom && h < r.hourTo : h >= r.hourFrom || h < r.hourTo; };
export function matches(r, text, command) {
  if (r.trigger === 'command') return command === r.pattern;
  if (r.trigger === 'button' || command) return false;
  const s = skeleton(text); const p = skeleton(r.pattern);
  if (r.trigger === 'exact') return text.trim().toLowerCase() === r.pattern || (p.trim() !== '' && s === p);
  return r.trigger === 'prefix' ? s.startsWith(p.trimEnd()) : matchPhrase(s, r.pattern);
}
async function fire(c, r, user, extra) {
  const { cfg } = mod(c, 'responses');
  // Три ограничителя: задержка правила, задержка чата, число ответов участнику в минуту.
  if (r.cooldown && !(await cache.add(`rc:${c.id}:${r.id}`, 1, { ttl: r.cooldown }))) return false;
  if (cfg.min_interval && !(await cache.add(`rm:${c.id}`, 1, { ttl: cfg.min_interval }))) return false;
  if ((await cache.incr(`ru:${c.id}:${user.id}`, 1, { ttl: 60 })) > cfg.user_limit) return false;
  const kb = parseButtons(r.buttons).rows; const opts = { ...extra, ...(kb.length ? { reply_markup: { inline_keyboard: kb } } : {}) };
  const res = r.media ? await sendMedia(c.id, r.media, r.text, opts) : await send(c.id, r.text, opts);
  if (res.ok && r.deleteAfter) await scheduleDelete(c.id, res.result.message_id, r.deleteAfter);
  return res.ok;
}
export async function autoRespond(c, m, command = null) {
  if (!mod(c, 'responses').on || !m.from || m.from.is_bot || m.via_bot || m.sender_chat) return false;
  const text = m.text ?? m.caption ?? '';
  if (!text) return false;
  const r = (await active(c.id)).find((x) => matches(x, text, command) && inHours(x, c.tz));
  return r ? fire(c, r, m.from, { reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true } }) : false;
}
export async function pressResponse(c, pattern, user) {
  if (!mod(c, 'responses').on) return false;
  const r = (await active(c.id)).find((x) => x.trigger === 'button' && x.pattern === pattern && inHours(x, c.tz));
  return r ? fire(c, r, user, {}) : false;
}
