// Сообщество: чтение с кешем, настройки модулей, списки. Любой запрос содержит chat_id.
import { cache } from 'sdk';
import { all, one, run, parse, sql } from '../utilities/sqlx.js';
import { now, isTimezone } from '../utilities/time.js';
import { AppError } from './errors.js';
import { platform } from './platform.js';
import { MODULES, moduleById, defaultsOf, coerce, fieldOf, planAllows, limitOf, PROFILES, LIST_KINDS } from './registry.js';
import { LANGS } from './users.js';

const key = (id) => `com:${id}`;
const listKey = (id) => `lst:${id}`;
export const dropCache = (chatId) => cache.delete(key(chatId)).catch(() => {});

export async function getCommunity(chatId) {
  const hit = await cache.get(key(chatId)).catch(() => null);
  if (hit) return hit;
  const r = await one(sql`SELECT * FROM communities WHERE chat_id = ${chatId}`);
  if (!r) return null;
  const mods = await all(sql`SELECT module, enabled, config FROM community_modules WHERE chat_id = ${chatId}`);
  const c = {
    id: r.chat_id, type: r.type, title: r.title, username: r.username, isForum: !!r.is_forum, linkedChatId: r.linked_chat_id,
    ownerId: r.owner_id, status: r.status, lang: r.lang, notifyLang: r.notify_lang ?? r.lang, tz: r.tz, logChatId: r.log_chat_id,
    plan: r.plan, profile: r.profile, botRights: parse(r.bot_rights, {}), locked: !!r.locked_permissions,
    mods: Object.fromEntries(mods.map((m) => [m.module, { enabled: !!m.enabled, config: parse(m.config, {}) }])),
    off: (await platform()).modules_off,
  };
  // Короткий ttl ограничивает устаревание, если параллельный запуск записал старую копию.
  await cache.set(key(chatId), c, { ttl: 60 }).catch(() => {});
  return c;
}

/** { on, cfg } — состояние модуля с учётом тарифа и глобального отключения. */
export function mod(c, id) {
  const def = moduleById(id); const row = c.mods[id];
  const on = def.chats.includes(c.type) && c.status === 'active' && !c.off.includes(id) && planAllows(c.plan, id)
    && (def.core || (row ? row.enabled : !!def.enabled));
  return { on, cfg: { ...defaultsOf(id), ...(row?.config ?? {}) } };
}
export const hasRight = (c, right) => c.botRights?.[right] === true;
/** Почему модуль недоступен: null | 'platform' | 'plan' | 'type' | ['can_…', …]. */
export function blocker(c, id) {
  const def = moduleById(id);
  if (!def.chats.includes(c.type)) return 'type';
  if (c.off.includes(id)) return 'platform';
  if (!planAllows(c.plan, id)) return 'plan';
  const missing = def.needs.filter((r) => !hasRight(c, r));
  return missing.length ? missing : null;
}

export async function setModule(chatId, id, { enabled, patch } = {}) {
  const def = moduleById(id);
  if (!def || def.scope === 'user') throw new AppError('bad_input');
  const clean = {};
  for (const [k, v] of Object.entries(patch ?? {})) {
    const f = fieldOf(id, k);
    const val = f ? coerce(f, v) : undefined;
    if (val === undefined) throw new AppError('bad_value');
    clean[k] = val;
  }
  const c = await getCommunity(chatId);
  if (!def.chats.includes(c.type)) throw new AppError('not_for_type');
  const cfg = { ...mod(c, id).cfg, ...clean };
  if (id === 'moderation' && !(cfg.t_log <= cfg.t_delete && cfg.t_delete <= cfg.t_restrict)) throw new AppError('bad_thresholds');
  const en = def.core ? 1 : enabled === undefined ? null : enabled ? 1 : 0;
  const initial = en ?? (def.enabled ? 1 : 0);
  // json_patch объединяет изменения атомарно: параллельная правка другого поля не теряется.
  await run(sql`INSERT INTO community_modules (chat_id, module, enabled, config, updated_at)
    VALUES (${chatId}, ${id}, ${initial}, ${JSON.stringify(clean)}, ${now()})
    ON CONFLICT(chat_id, module) DO UPDATE SET enabled = coalesce(${en}, community_modules.enabled),
      config = json_patch(community_modules.config, excluded.config), updated_at = excluded.updated_at`);
  await dropCache(chatId);
}
export async function resetModule(chatId, id) {
  await run(sql`DELETE FROM community_modules WHERE chat_id = ${chatId} AND module = ${id}`);
  await dropCache(chatId);
}
export async function resetAll(chatId) {
  await run(sql`DELETE FROM community_modules WHERE chat_id = ${chatId}`);
  await run(sql`UPDATE communities SET profile = NULL, log_chat_id = NULL, updated_at = ${now()} WHERE chat_id = ${chatId}`);
  await dropCache(chatId);
}
export async function applyProfile(chatId, name) {
  const p = PROFILES[name];
  if (!p) throw new AppError('bad_input');
  const c = await getCommunity(chatId);
  const fits = (id) => moduleById(id).chats.includes(c.type);
  if (name !== 'custom') {
    for (const m of ['moderation', 'antiads', 'antiflood', 'content']) if (fits(m)) await resetModule(chatId, m);
    for (const m of p.on) if (fits(m)) await setModule(chatId, m, { enabled: true });
    for (const m of p.off) if (fits(m)) await setModule(chatId, m, { enabled: false });
  }
  for (const [m, patch] of Object.entries(p.config)) if (fits(m)) await setModule(chatId, m, { patch });
  await run(sql`UPDATE communities SET profile = ${name}, updated_at = ${now()} WHERE chat_id = ${chatId}`);
  await dropCache(chatId);
}
export async function setCommunity(chatId, patch) {
  if ('lang' in patch) {
    if (!LANGS.includes(patch.lang)) throw new AppError('bad_value');
    await run(sql`UPDATE communities SET lang = ${patch.lang} WHERE chat_id = ${chatId}`);
  }
  if ('notifyLang' in patch) {
    if (patch.notifyLang !== null && !LANGS.includes(patch.notifyLang)) throw new AppError('bad_value');
    await run(sql`UPDATE communities SET notify_lang = ${patch.notifyLang} WHERE chat_id = ${chatId}`);
  }
  if ('tz' in patch) {
    if (!isTimezone(patch.tz)) throw new AppError('bad_value');
    await run(sql`UPDATE communities SET tz = ${patch.tz} WHERE chat_id = ${chatId}`);
  }
  if ('logChatId' in patch) await run(sql`UPDATE communities SET log_chat_id = ${patch.logChatId} WHERE chat_id = ${chatId}`);
  await dropCache(chatId);
}

// ── Списки ───────────────────────────────────────────────────────────────────
export function normalizeEntry(kind, raw) {
  const s = String(raw ?? '').trim();
  if (kind === 'trusted_user' || kind === 'blocked_user' || kind === 'ad_permit') return /^\d{1,16}$/.test(s) ? String(Number(s)) : null;
  if (kind === 'allow_domain' || kind === 'block_domain') {
    const d = s.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#:].*$/, '').replace(/\.$/, '');
    return /^([^\s.@]+\.)+[^\s.@]{2,}$/.test(d) && d.length < 254 ? d : null;
  }
  if (kind === 'allow_channel') {
    const m = s.replace(/^https?:\/\/(t|telegram)\.me\//i, '@').match(/^(@[a-z][a-z0-9_]{3,31}|-100\d{5,14})$/i);
    return m ? m[1].toLowerCase() : null;
  }
  return s.length >= 2 && s.length <= 100 ? s.toLowerCase().replace(/\s+/g, ' ') : null;
}
export async function lists(chatId) {
  const hit = await cache.get(listKey(chatId)).catch(() => null);
  const rows = hit ?? await all(sql`SELECT kind, value, expires_at FROM list_entries WHERE chat_id = ${chatId}`);
  if (!hit) await cache.set(listKey(chatId), rows, { ttl: 60 }).catch(() => {}); // больше 64 КБ — работаем из БД
  const out = Object.fromEntries(LIST_KINDS.map((k) => [k, new Set()])); const t = now();
  for (const r of rows) if (!r.expires_at || r.expires_at > t) out[r.kind]?.add(r.value);
  return out;
}
export async function addEntry(chatId, kind, raw, { by = null, note = null, expiresAt = null } = {}) {
  if (!LIST_KINDS.includes(kind)) throw new AppError('bad_input');
  const value = normalizeEntry(kind, raw);
  if (!value) throw new AppError('bad_value');
  const c = await getCommunity(chatId);
  const n = (await one(sql`SELECT count(*) AS n FROM list_entries WHERE chat_id = ${chatId} AND kind = ${kind}`)).n;
  if (n >= limitOf(c.plan, 'list')) throw new AppError('limit', { n });
  // Доверенный и заблокированный — взаимоисключающие состояния.
  const opposite = { trusted_user: 'blocked_user', blocked_user: 'trusted_user', allow_domain: 'block_domain', block_domain: 'allow_domain' }[kind];
  if (opposite) await run(sql`DELETE FROM list_entries WHERE chat_id = ${chatId} AND kind = ${opposite} AND value = ${value}`);
  await run(sql`INSERT INTO list_entries (chat_id, kind, value, note, created_by, expires_at, created_at)
    VALUES (${chatId}, ${kind}, ${value}, ${note}, ${by}, ${expiresAt}, ${now()})
    ON CONFLICT(chat_id, kind, value) DO UPDATE SET note = excluded.note, expires_at = excluded.expires_at`);
  await cache.delete(listKey(chatId)).catch(() => {});
  return value;
}
export async function removeEntry(chatId, kind, value) {
  const r = await run(sql`DELETE FROM list_entries WHERE chat_id = ${chatId} AND kind = ${kind} AND value = ${String(value)}`);
  await cache.delete(listKey(chatId)).catch(() => {});
  return r.rowsAffected > 0;
}
export const moduleList = (c) => MODULES.filter((m) => m.chats.includes(c.type));
