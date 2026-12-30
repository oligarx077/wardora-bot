// Проверка среды на платформе (без отправки сообщений):
//   npx tgcloud run tasks/diagnostics '{}'
import { api, cache, kv, db } from 'sdk';
import { sql, claim } from '../lib/utilities/sqlx.js';
import { skeleton, matchPhrase } from '../lib/moderation/normalize.js';
import { utf8 } from '../lib/utilities/text.js';
import { platform } from '../lib/core/platform.js';

export default async function () {
  const out = []; const id = `diag:${Date.now()}`;
  const check = async (name, fn) => { try { out.push({ name, ok: (await fn()) !== false }); } catch (e) { out.push({ name, ok: false, error: String(e?.description ?? e?.message ?? e) }); } };
  await check('api.getMe', async () => (await api.getMe()).id > 0);
  await check('cache: add/incr/delete', async () => (await cache.add(id, 1, { ttl: 30 })) && !(await cache.add(id, 1, { ttl: 30 })) && (await cache.incr(id)) === 2 && (await cache.delete(id)));
  await check('kv: set/get/delete', async () => { await kv.set(id, { a: 1 }, { ttl: 60 }); return (await kv.get(id, { consistent: true })).a === 1 && kv.delete(id); });
  await check('db: таблицы созданы', async () => { const r = await db.get(sql`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('communities', 'publication_history', 'platform_settings')`); return r.n === 3; });
  await check('db: json_patch', async () => (await db.get(sql`SELECT json_patch('{"a":1}', '{"b":2}') AS j`)).j === '{"a":1,"b":2}');
  await check('db: claim идемпотентен', async () => { const a = await claim(id); const b = await claim(id); await db.run(sql`DELETE FROM processed_events WHERE key = ${id}`); return a && !b; });
  await check('строки: нормализация', () => matchPhrase(skeleton('КАЗИНO онлайн'), 'казино*'));
  await check('строки: UTF-8', () => utf8('Ўқ').length === 4);
  await check('setup выполнен', async () => (await platform()).bot_id > 0 && (await platform()).super_admins.length > 0);
  for (const r of out) console[r.ok ? 'log' : 'error'](`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}${r.error ? ` — ${r.error}` : ''}`);
  return { passed: out.filter((r) => r.ok).length, failed: out.filter((r) => !r.ok).map((r) => r.name) };
}
