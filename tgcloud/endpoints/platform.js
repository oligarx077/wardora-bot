// Панель владельца платформы. Доступ — только для настроенных Telegram User ID.
import { tasks } from 'sdk';
import { endpoint } from '../lib/core/runtime.js';
import { AppError } from '../lib/core/errors.js';
import { isSuperAdmin, platform, setPlatform } from '../lib/core/platform.js';
import { MODULES, PLANS, moduleById } from '../lib/core/registry.js';
import { getCommunity, dropCache } from '../lib/core/community.js';
import { refresh } from '../lib/core/lifecycle.js';
import { audit } from '../lib/core/audit.js';
import { all, one, run, sql } from '../lib/utilities/sqlx.js';
import { now } from '../lib/utilities/time.js';

const ACTIONS = {
  async module({ id, off }) {
    const m = moduleById(id); if (!m || typeof off !== 'boolean' || m.core) throw new AppError('bad_input');
    const cur = new Set((await platform()).modules_off); if (off) cur.add(id); else cur.delete(id); await setPlatform({ modules_off: [...cur] });
  },
  async suspend({ chatId, value }, by) {
    if (!(await getCommunity(chatId))) throw new AppError('not_found');
    await run(sql`UPDATE communities SET status = ${value ? 'suspended' : 'no_rights'} WHERE chat_id = ${chatId}`); await dropCache(chatId);
    await audit(chatId, { op: value ? 'suspended' : 'resumed', actor: by }); if (!value) await refresh(chatId);
  },
  async plan({ chatId, value }, by) {
    if (!Object.hasOwn(PLANS, value) || !(await getCommunity(chatId))) throw new AppError('bad_input');
    await run(sql`UPDATE communities SET plan = ${value} WHERE chat_id = ${chatId}`); await dropCache(chatId); await audit(chatId, { op: 'plan', actor: by, target: value });
  },
  async broadcast({ texts, confirm }) {
    const clean = Object.fromEntries(['uz', 'ru', 'en'].map((l) => [l, String(texts?.[l] ?? '').trim().slice(0, 3000)]));
    if (confirm !== true || !Object.values(clean).some(Boolean)) throw new AppError('bad_input');
    await tasks.enqueue('broadcast', { id: now(), texts: clean });
  },
};
export default endpoint('platform', async (x, { user }) => {
  if (!(await isSuperAdmin(user.id))) throw new AppError('no_access');
  if (x.action) { if (!Object.hasOwn(ACTIONS, x.action)) throw new AppError('bad_input'); await ACTIONS[x.action](x, user.id); }
  const q = `%${String(x.q ?? '').replace(/[%_\\]/g, '').slice(0, 40)}%`; const off = new Set((await platform()).modules_off);
  return {
    totals: await one(sql`SELECT (SELECT count(*) FROM communities) AS communities, (SELECT count(*) FROM communities WHERE status = 'active') AS active, (SELECT count(*) FROM communities WHERE status = 'suspended') AS suspended,
      (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM users WHERE notify_opt_in = 1 AND started = 1) AS subscribers, (SELECT count(*) FROM error_logs WHERE created_at > ${now() - 86400}) AS errors`),
    modules: MODULES.map((m) => ({ id: m.id, off: off.has(m.id), core: !!m.core })), plans: Object.keys(PLANS),
    communities: await all(sql`SELECT chat_id, title, type, status, plan, owner_id, created_at FROM communities WHERE title LIKE ${q} OR CAST(chat_id AS TEXT) LIKE ${q} ORDER BY created_at DESC LIMIT 100`),
    errors: await all(sql`SELECT id, place, code, message, chat_id, created_at FROM error_logs ORDER BY id DESC LIMIT 50`),
  };
});
