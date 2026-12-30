// Публикации: черновики, расписание, отправка ровно один раз на каждый слот.
import { tasks } from 'sdk';
import { all, one, run, sql } from '../utilities/sqlx.js';
import { now, nextRun, isTimezone } from '../utilities/time.js';
import { parseButtons, stripTags } from '../utilities/text.js';
import { getCommunity, mod } from '../core/community.js';
import { authorize, roleOf, memberCan } from '../core/access.js';
import { limitOf } from '../core/registry.js';
import { AppError, logError } from '../core/errors.js';
import { audit } from '../core/audit.js';
import { tryApi, send, sendMedia } from '../core/telegram.js';
import { scheduleDelete } from '../moderation/sanctions.js';
import { bump } from '../analytics/stats.js';

export const POST_KINDS = ['photo', 'video', 'animation', 'document', 'audio'];
export const REPEATS = ['none', 'daily', 'weekly', 'monthly'];

export async function createPost(ownerId, tz = 'Asia/Tashkent') {
  const n = (await one(sql`SELECT count(*) AS n FROM scheduled_posts WHERE owner_id = ${ownerId} AND status IN ('draft', 'scheduled')`)).n;
  if (n >= limitOf('free', 'posts')) throw new AppError('limit', { n });
  return (await run(sql`INSERT INTO scheduled_posts (owner_id, tz, created_at, updated_at) VALUES (${ownerId}, ${tz}, ${now()}, ${now()}) RETURNING id`)).rows[0].id;
}
const load = async (r) => ({
  id: r.id, ownerId: r.owner_id, text: r.text ?? '', buttons: r.buttons ?? '', status: r.status, runAt: r.run_at, repeat: r.repeat, tz: r.tz,
  pin: !!r.pin, silent: !!r.silent, sign: !!r.sign, deleteAfter: r.delete_after,
  media: await all(sql`SELECT id, kind, file_id FROM post_media WHERE post_id = ${r.id} ORDER BY position, id`),
  targets: await all(sql`SELECT t.chat_id, c.title, c.type FROM post_targets t JOIN communities c ON c.chat_id = t.chat_id WHERE t.post_id = ${r.id}`),
});
/** Публикация доступна только автору. */
export async function getPost(id, ownerId) {
  const r = await one(sql`SELECT * FROM scheduled_posts WHERE id = ${id} AND owner_id = ${ownerId}`);
  if (!r) throw new AppError('not_found');
  return load(r);
}
export const listPosts = (ownerId, status = null) => all(sql`SELECT p.id, p.status, p.run_at, p.repeat, p.tz, substr(p.text, 1, 120) AS text,
  (SELECT count(*) FROM post_targets t WHERE t.post_id = p.id) AS targets, (SELECT count(*) FROM post_media m WHERE m.post_id = p.id) AS media
  FROM scheduled_posts p WHERE p.owner_id = ${ownerId} AND (${status} IS NULL OR p.status = ${status}) ORDER BY coalesce(p.run_at, p.created_at) DESC LIMIT 60`);

export async function updatePost(id, ownerId, patch) {
  const p = await getPost(id, ownerId);
  if (p.status === 'done' || p.status === 'cancelled') throw new AppError('post_closed');
  const next = { ...p };
  for (const k of ['pin', 'silent', 'sign']) if (k in patch) { if (typeof patch[k] !== 'boolean') throw new AppError('bad_value'); next[k] = patch[k]; }
  if ('text' in patch) { if (typeof patch.text !== 'string' || patch.text.length > 12000) throw new AppError('bad_value'); next.text = patch.text; }
  if ('buttons' in patch) { if (typeof patch.buttons !== 'string' || parseButtons(patch.buttons).errors.length) throw new AppError('bad_buttons'); next.buttons = patch.buttons; }
  if ('repeat' in patch) { if (!REPEATS.includes(patch.repeat)) throw new AppError('bad_value'); next.repeat = patch.repeat; }
  if ('tz' in patch) { if (!isTimezone(patch.tz)) throw new AppError('bad_value'); next.tz = patch.tz; }
  // deleteMessage работает только 48 часов после отправки, поэтому максимум — 47.
  if ('deleteAfter' in patch) { if (!Number.isInteger(patch.deleteAfter) || patch.deleteAfter < 0 || patch.deleteAfter > 47) throw new AppError('bad_value'); next.deleteAfter = patch.deleteAfter; }
  await run(sql`UPDATE scheduled_posts SET text = ${next.text}, buttons = ${next.buttons}, repeat = ${next.repeat}, tz = ${next.tz}, pin = ${next.pin ? 1 : 0}, silent = ${next.silent ? 1 : 0},
    sign = ${next.sign ? 1 : 0}, delete_after = ${next.deleteAfter}, updated_at = ${now()} WHERE id = ${id} AND owner_id = ${ownerId}`);
  return getPost(id, ownerId);
}
export async function addMedia(id, ownerId, { kind, file_id: fileId }, position = now()) {
  await getPost(id, ownerId);
  if (!POST_KINDS.includes(kind) || typeof fileId !== 'string') throw new AppError('bad_media');
  // Проверка и вставка одним запросом: элементы альбома приходят параллельно.
  const r = await run(sql`INSERT INTO post_media (post_id, kind, file_id, position)
    SELECT ${id}, ${kind}, ${fileId}, ${position} WHERE (SELECT count(*) FROM post_media WHERE post_id = ${id}) < 10 RETURNING id`);
  if (!r.rows.length) throw new AppError('album_limit');
}
export async function clearMedia(id, ownerId) { await getPost(id, ownerId); await run(sql`DELETE FROM post_media WHERE post_id = ${id}`); }

const postRight = (c) => (c.type === 'channel' ? 'can_post_messages' : null);
export async function setTargets(id, ownerId, chatIds) {
  await getPost(id, ownerId);
  const ids = [...new Set(chatIds)];
  if (ids.length > 20) throw new AppError('bad_value');
  for (const chatId of ids) {
    const { c } = await authorize(chatId, ownerId, 'posts');
    if (postRight(c)) await authorize(chatId, ownerId, 'posts', { right: postRight(c) });
  }
  await run(sql`DELETE FROM post_targets WHERE post_id = ${id}`);
  for (const chatId of ids) await run(sql`INSERT INTO post_targets (post_id, chat_id) VALUES (${id}, ${chatId})`);
}

/** Проверка состава до планирования: понятная ошибка вместо отказа Telegram ночью. */
export function validatePost(p, signature = '') {
  if (!p.text.trim() && !p.media.length) throw new AppError('post_empty');
  const length = stripTags(p.text).length + (signature ? stripTags(signature).length + 2 : 0);
  if (length > 4096) throw new AppError('too_long', { n: 4096 });
  if (p.media.length === 1 && length > 1024) throw new AppError('too_long', { n: 1024 });
  if (p.media.length > 1) {
    const kinds = new Set(p.media.map((m) => m.kind));
    if (kinds.has('animation')) throw new AppError('album_animation');
    if ((kinds.has('document') || kinds.has('audio')) && kinds.size > 1) throw new AppError('album_mixed');
    if (!p.buttons && length > 1024) throw new AppError('too_long', { n: 1024 });
    if (p.buttons && !p.text.trim()) throw new AppError('album_buttons');
  }
}
export async function schedulePost(id, ownerId, runAt) {
  const p = await getPost(id, ownerId);
  if (!p.targets.length) throw new AppError('no_targets');
  for (const x of p.targets) validatePost(p, await signatureFor(await getCommunity(x.chat_id), p));
  if (!Number.isInteger(runAt) || runAt < now() - 60 || runAt > now() + 366 * 86400) throw new AppError('bad_time');
  const r = await run(sql`UPDATE scheduled_posts SET status = 'scheduled', run_at = ${runAt}, updated_at = ${now()} WHERE id = ${id} AND owner_id = ${ownerId} AND status IN ('draft', 'scheduled') RETURNING id`);
  if (!r.rows.length) throw new AppError('post_closed');
  for (const x of p.targets) await audit(x.chat_id, { op: 'post_scheduled', actor: ownerId, target: `#${id}` });
}
export async function publishNow(id, ownerId) {
  await schedulePost(id, ownerId, now());
  await dispatchPosts(id);
}
export async function cancelPost(id, ownerId) {
  const p = await getPost(id, ownerId);
  const r = await run(sql`UPDATE scheduled_posts SET status = 'cancelled', updated_at = ${now()} WHERE id = ${id} AND status IN ('draft', 'scheduled') RETURNING id`);
  if (!r.rows.length) throw new AppError('post_closed');
  for (const x of p.targets) await audit(x.chat_id, { op: 'post_cancelled', actor: ownerId, target: `#${id}` });
}
export async function removePost(id, ownerId) {
  const p = await getPost(id, ownerId);
  if (p.status === 'scheduled') throw new AppError('cancel_first');
  for (const tbl of ['post_media', 'post_targets']) await run(sql`DELETE FROM ${sql.raw(tbl)} WHERE post_id = ${id}`);
  await run(sql`DELETE FROM scheduled_posts WHERE id = ${id} AND owner_id = ${ownerId}`);
}

/** Передаёт наступившие публикации в задачи. Сначала очередь, затем сдвиг run_at:
 *  сбой между шагами даст повтор задачи, но не вторую публикацию — слот уникален. */
export async function dispatchPosts(onlyId = null) {
  const due = await all(sql`SELECT id, run_at, repeat, tz FROM scheduled_posts WHERE status = 'scheduled' AND run_at <= ${now()} AND (${onlyId} IS NULL OR id = ${onlyId}) ORDER BY run_at LIMIT 6`);
  for (const p of due) {
    await tasks.enqueue('publishPost', { postId: p.id, slot: p.run_at });
    const next = nextRun(p.run_at, p.repeat, p.tz);
    await run(sql`UPDATE scheduled_posts SET run_at = ${next ?? p.run_at}, status = ${next ? 'scheduled' : 'done'} WHERE id = ${p.id} AND run_at = ${p.run_at} AND status = 'scheduled'`);
  }
}
async function signatureFor(c, p) {
  if (!p.sign || !c) return '';
  const { cfg } = mod(c, 'publishing');
  return cfg.sign ? cfg.signature : '';
}

/** Отправка состава в чат. Возвращает { ok, ids } или отказ Telegram. */
export async function deliver(chatId, p, signature = '') {
  const text = [p.text, signature].filter((x) => x?.trim()).join('\n\n');
  const kb = parseButtons(p.buttons).rows; const extra = { disable_notification: p.silent, ...(kb.length ? { reply_markup: { inline_keyboard: kb } } : {}) };
  if (!p.media.length) { const r = await send(chatId, text, extra); return r.ok ? { ok: true, ids: [r.result.message_id] } : r; }
  if (p.media.length === 1) { const r = await sendMedia(chatId, p.media[0], text, extra); return r.ok ? { ok: true, ids: [r.result.message_id] } : r; }
  // sendMediaGroup не поддерживает кнопки: текст с кнопками идёт отдельным сообщением.
  const media = p.media.map((m, i) => ({ type: m.kind, media: m.file_id, ...(i === 0 && text && !kb.length ? { caption: text, parse_mode: 'HTML' } : {}) }));
  const r = await tryApi('sendMediaGroup', { chat_id: chatId, media, disable_notification: p.silent });
  if (!r.ok) return r;
  const ids = r.result.map((m) => m.message_id);
  if (kb.length) { const b = await send(chatId, text, extra); if (b.ok) ids.push(b.result.message_id); }
  return { ok: true, ids };
}

export async function runPublication(postId, slot) {
  const row = await one(sql`SELECT * FROM scheduled_posts WHERE id = ${postId}`);
  if (!row || row.status === 'cancelled') return;
  const p = await load(row); let retry = 0;
  for (const target of p.targets) {
    const id = await claimSlot(postId, target.chat_id, slot);
    if (!id) continue;
    const finish = (status, { ids = null, error = null, deleteAt = null } = {}) => run(sql`UPDATE publication_history SET status = ${status}, message_ids = ${ids ? JSON.stringify(ids) : null}, error = ${error}, delete_at = ${deleteAt} WHERE id = ${id}`);
    const c = await getCommunity(target.chat_id);
    const deny = await denial(c, p.ownerId);
    if (deny) { await finish('failed', { error: deny }); await audit(target.chat_id, { op: 'post_failed', actor: p.ownerId, target: `#${postId}`, result: deny }); continue; }
    let r;
    try { r = await deliver(c.id, p, await signatureFor(c, p)); } catch (e) {
      // Ответ не получен: неизвестно, вышла ли публикация. Повтор мог бы создать дубль.
      await logError('publishPost', e, c.id); await finish('unknown', { error: 'no_response' }); continue;
    }
    if (!r.ok && r.retryAfter) {
      const a = (await one(sql`SELECT attempts FROM publication_history WHERE id = ${id}`)).attempts;
      if (a < 5) { await finish('retry', { error: '429' }); retry = Math.max(retry, r.retryAfter + 1); continue; }
    }
    if (!r.ok) { await finish('failed', { error: String(r.error).slice(0, 200) }); await audit(c.id, { op: 'post_failed', actor: p.ownerId, target: `#${postId}`, result: r.error }); continue; }
    const deleteAt = p.deleteAfter ? now() + p.deleteAfter * 3600 : null;
    await finish('published', { ids: r.ids, deleteAt });
    if (deleteAt) await scheduleDelete(c.id, r.ids, p.deleteAfter * 3600);
    if (p.pin) await tryApi('pinChatMessage', { chat_id: c.id, message_id: r.ids[0], disable_notification: true }, { place: 'pinPost' });
    await bump(c, 'posts'); await audit(c.id, { op: 'post_published', actor: p.ownerId, target: `#${postId}` });
  }
  if (retry) await tasks.enqueue('publishPost', { postId, slot }, { delay: retry });
}
async function claimSlot(postId, chatId, slot) {
  const ins = await run(sql`INSERT INTO publication_history (post_id, chat_id, slot, status, created_at) VALUES (${postId}, ${chatId}, ${slot}, 'sending', ${now()})
    ON CONFLICT(post_id, chat_id, slot) DO NOTHING RETURNING id`);
  if (ins.rows.length) return ins.rows[0].id;
  const again = await run(sql`UPDATE publication_history SET status = 'sending', attempts = attempts + 1 WHERE post_id = ${postId} AND chat_id = ${chatId} AND slot = ${slot} AND status = 'retry' RETURNING id`);
  return again.rows[0]?.id ?? null;
}
/** Автор мог потерять права уже после планирования. */
async function denial(c, ownerId) {
  if (!c || c.status !== 'active') return `status:${c?.status ?? 'deleted'}`;
  if (!mod(c, 'publishing').on) return 'module_off';
  const { role, member } = await roleOf(c.id, ownerId, { fresh: true });
  if (!['owner', 'admin'].includes(role)) return 'author_not_admin';
  const right = postRight(c);
  if (right && !memberCan(member, right)) return 'author_right';
  if (right && c.botRights[right] !== true) return 'bot_right';
  return null;
}
export const markStuck = () => run(sql`UPDATE publication_history SET status = 'unknown', error = 'interrupted' WHERE status = 'sending' AND created_at < ${now() - 900}`);

/** Календарь сообщества: запланированное и опубликованное за период. */
export async function calendar(chatId, from, to) {
  const planned = await all(sql`SELECT p.id, p.owner_id, p.run_at, p.repeat, substr(p.text, 1, 120) AS text FROM post_targets t JOIN scheduled_posts p ON p.id = t.post_id
    WHERE t.chat_id = ${chatId} AND p.status = 'scheduled' AND p.run_at < ${to} ORDER BY p.run_at LIMIT 200`);
  const items = [];
  for (const p of planned) for (let ts = p.run_at, n = 0; ts && ts < to && n < 62; ts = nextRun(ts, p.repeat, 'Asia/Tashkent', ts), n++) if (ts >= from) items.push({ id: p.id, ownerId: p.owner_id, at: ts, text: p.text, status: 'scheduled', repeat: p.repeat });
  const history = await all(sql`SELECT h.id, h.post_id, h.slot, h.status, h.error, h.created_at, substr(p.text, 1, 120) AS text FROM publication_history h LEFT JOIN scheduled_posts p ON p.id = h.post_id
    WHERE h.chat_id = ${chatId} AND h.created_at BETWEEN ${from} AND ${to} ORDER BY h.id DESC LIMIT 200`);
  return [...items, ...history.map((h) => ({ id: h.post_id, at: h.created_at, text: h.text, status: h.status, error: h.error }))].sort((a, b) => a.at - b.at);
}
/** Администратор сообщества может снять чужую публикацию со своего чата. */
export async function detachPost(postId, chatId, actorId) {
  const r = await run(sql`DELETE FROM post_targets WHERE post_id = ${postId} AND chat_id = ${chatId}`);
  if (!r.rowsAffected) throw new AppError('not_found');
  await audit(chatId, { op: 'post_cancelled', actor: actorId, target: `#${postId}` });
}
