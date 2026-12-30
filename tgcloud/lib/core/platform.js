// Глобальные настройки платформы: владелец, адрес Mini App, доступность модулей.
import { cache } from 'sdk';
import { all, run, parse, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';

const KEY = 'platform';
const DEFAULTS = { super_admins: [], mini_app_url: '', bot_username: '', bot_id: 0, modules_off: [] };

export async function platform() {
  const hit = await cache.get(KEY).catch(() => null);
  if (hit) return hit;
  const rows = await all(sql`SELECT key, value FROM platform_settings`);
  const out = { ...DEFAULTS };
  for (const r of rows) if (r.key in DEFAULTS) out[r.key] = parse(r.value, DEFAULTS[r.key]);
  await cache.set(KEY, out, { ttl: 300 }).catch(() => {});
  return out;
}
export async function setPlatform(patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULTS)) continue;
    await run(sql`INSERT INTO platform_settings (key, value, updated_at) VALUES (${k}, ${JSON.stringify(v)}, ${now()})
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`);
  }
  await cache.delete(KEY).catch(() => {});
}
export const isSuperAdmin = async (userId) => (await platform()).super_admins.includes(userId);
