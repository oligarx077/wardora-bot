// Медиаинструменты личного чата: библиотека file_id и закладки. Внешние сайты не запрашиваются.
import { all, one, run, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';
import { limitOf } from '../core/registry.js';
import { AppError } from '../core/errors.js';
import { parseUrl, telegramLink } from '../moderation/content.js';
import { member } from '../core/access.js';
import { getCommunity } from '../core/community.js';
import { tryApi, sendMedia } from '../core/telegram.js';

// Структура адресов площадок: определяем только тип ссылки, сам адрес не открываем.
const PLATFORMS = [
  ['youtube_shorts', /^(m\.)?youtube\.com$/, /^\/shorts\/[\w-]{11}/], ['youtube', /^(m\.|music\.)?youtube\.com$/, /^\/(watch\?(.*&)?v=[\w-]{11}|live\/[\w-]{11}|playlist\?)/], ['youtube', /^youtu\.be$/, /^\/[\w-]{11}/],
  ['instagram_reels', /^instagram\.com$/, /^\/([\w.]+\/)?reels?\/[\w-]+/], ['instagram', /^instagram\.com$/, /^\/([\w.]+\/)?(p|tv|stories)\/[\w.-]+/],
  ['tiktok', /^tiktok\.com$/, /^\/(@[\w.-]+\/(video|photo)\/\d+|t\/\w+)/], ['tiktok', /^(vm|vt)\.tiktok\.com$/, /^\/\w+/],
  ['facebook', /^(m\.|web\.)?facebook\.com$/, /^\/(watch|reel|share|[\w.]+\/(videos|posts)|photo|story\.php|permalink\.php)/], ['facebook', /^fb\.watch$/, /^\/\w+/],
];
const HOSTS = /(^|\.)(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch)$/;
/** { platform, valid, url } либо null, если ссылка не относится к поддерживаемым площадкам. */
export function detectPlatform(raw) {
  const u = parseUrl(raw);
  if (!u || !['http', 'https'].includes(u.scheme) || !HOSTS.test(u.host)) return null;
  const hit = PLATFORMS.find(([, h, p]) => h.test(u.host) && p.test(u.rest));
  if (hit) return { platform: hit[0], valid: true, url: u.url };
  const host = u.host.replace(/^.*?(youtube|youtu\.be|instagram|tiktok|facebook|fb\.watch).*$/, '$1');
  return { platform: { 'youtu.be': 'youtube', 'fb.watch': 'facebook' }[host] ?? host, valid: false, url: u.url };
}
const count = async (q) => (await one(q)).n;
export async function saveBookmark(userId, raw) {
  const p = detectPlatform(raw);
  if (!p?.valid) throw new AppError('bad_link');
  if ((await count(sql`SELECT count(*) AS n FROM bookmarks WHERE user_id = ${userId}`)) >= limitOf('free', 'bookmarks')) throw new AppError('limit');
  await run(sql`INSERT INTO bookmarks (user_id, url, platform, created_at) VALUES (${userId}, ${p.url.slice(0, 1000)}, ${p.platform}, ${now()}) ON CONFLICT(user_id, url) DO NOTHING`);
  return p;
}
export const listBookmarks = (userId, limit = 100) => all(sql`SELECT id, url, platform, created_at FROM bookmarks WHERE user_id = ${userId} ORDER BY id DESC LIMIT ${limit}`);
export const deleteBookmark = (userId, id) => run(sql`DELETE FROM bookmarks WHERE id = ${id} AND user_id = ${userId}`);

export async function saveFile(userId, f) {
  if ((await count(sql`SELECT count(*) AS n FROM media_files WHERE user_id = ${userId}`)) >= limitOf('free', 'media')) throw new AppError('limit');
  const r = await run(sql`INSERT INTO media_files (user_id, file_id, file_unique_id, kind, name, mime, size, created_at) VALUES (${userId}, ${f.file_id}, ${f.file_unique_id}, ${f.kind}, ${f.name}, ${f.mime}, ${f.size}, ${now()})
    ON CONFLICT(user_id, file_unique_id) DO UPDATE SET file_id = excluded.file_id RETURNING id`);
  return r.rows[0].id;
}
export const listFiles = (userId, limit = 100) => all(sql`SELECT id, file_id, kind, name, mime, size, created_at FROM media_files WHERE user_id = ${userId} ORDER BY id DESC LIMIT ${limit}`);
export const deleteFile = (userId, id) => run(sql`DELETE FROM media_files WHERE id = ${id} AND user_id = ${userId}`);
export async function resendFile(userId, id) {
  const f = await one(sql`SELECT kind, file_id FROM media_files WHERE id = ${id} AND user_id = ${userId}`);
  if (!f) throw new AppError('not_found');
  const r = await sendMedia(userId, f, '');
  if (!r.ok) throw new AppError('tg_error', { text: r.error });
}

/** Копия публикации по ссылке t.me. Закрытый чат — только если сам пользователь в нём состоит. */
export async function copyByLink(userId, raw) {
  const u = parseUrl(raw); const l = u && telegramLink(u);
  if (!l?.messageId) throw new AppError('bad_link');
  if (l.kind === 'private') {
    if (!Number.isSafeInteger(l.chatId) || !(await getCommunity(l.chatId))) throw new AppError('link_no_access');
    const m = await member(l.chatId, userId, { fresh: true });
    if (!m || ['left', 'kicked'].includes(m.status) || (m.status === 'restricted' && !m.is_member)) throw new AppError('link_no_access');
  }
  const r = await tryApi('copyMessage', { chat_id: userId, from_chat_id: l.kind === 'private' ? l.chatId : `@${l.name}`, message_id: l.messageId });
  if (!r.ok) throw new AppError('link_no_access');
}
