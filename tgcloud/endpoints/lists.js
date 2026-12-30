import { endpoint } from '../lib/core/runtime.js';
import { authorize } from '../lib/core/access.js';
import { addEntry, removeEntry } from '../lib/core/community.js';
import { LIST_KINDS } from '../lib/core/registry.js';
import { AppError } from '../lib/core/errors.js';
import { audit } from '../lib/core/audit.js';
import { all, sql } from '../lib/utilities/sqlx.js';
import { now } from '../lib/utilities/time.js';

export default endpoint('lists', async ({ chatId, kind, action, value, hours }, { user }) => {
  const { c } = await authorize(chatId, user.id, 'lists');
  if (!LIST_KINDS.includes(kind)) throw new AppError('bad_input');
  if (action === 'add') {
    const values = String(value ?? '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 50);
    if (!values.length) throw new AppError('bad_value');
    const h = Number.isInteger(hours) && hours > 0 && hours <= 8760 ? hours : null;
    for (const v of values) await addEntry(c.id, kind, v, { by: user.id, expiresAt: h ? now() + h * 3600 : null });
    await audit(c.id, { op: 'list', actor: user.id, target: kind, reason: `+${values.length}` });
  } else if (action === 'remove' && (await removeEntry(c.id, kind, value))) await audit(c.id, { op: 'list', actor: user.id, target: String(value), reason: `-${kind}` });
  return { items: await all(sql`SELECT l.value, l.expires_at, l.created_at, m.first_name FROM list_entries l LEFT JOIN known_members m ON m.chat_id = l.chat_id AND l.kind IN ('trusted_user', 'blocked_user', 'ad_permit') AND m.user_id = CAST(l.value AS INTEGER)
    WHERE l.chat_id = ${c.id} AND l.kind = ${kind} AND (l.expires_at IS NULL OR l.expires_at > ${now()}) ORDER BY l.id DESC LIMIT 500`) };
});
