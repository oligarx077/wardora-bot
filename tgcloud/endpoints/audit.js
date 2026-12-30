import { endpoint } from '../lib/core/runtime.js';
import { authorize } from '../lib/core/access.js';
import { all, sql } from '../lib/utilities/sqlx.js';

export default endpoint('audit', async ({ chatId, before = null, op = null }, { user }) => {
  const { c } = await authorize(chatId, user.id, 'audit', { allowInactive: true });
  return { items: await all(sql`SELECT a.id, a.actor_id, a.op, a.target, a.reason, a.result, a.created_at, m.first_name AS actor_name FROM audit_logs a LEFT JOIN known_members m ON m.chat_id = a.chat_id AND m.user_id = a.actor_id
    WHERE a.chat_id = ${c.id} AND (${before} IS NULL OR a.id < ${before}) AND (${op} IS NULL OR a.op = ${op}) ORDER BY a.id DESC LIMIT 50`) };
});
