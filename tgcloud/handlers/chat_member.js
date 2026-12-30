import { handler } from '../lib/core/runtime.js';
import { ensureCommunity } from '../lib/core/lifecycle.js';
import { forgetMember, isTgAdmin } from '../lib/core/access.js';
import { platform } from '../lib/core/platform.js';
import { audit } from '../lib/core/audit.js';
import { onJoin, onLeave } from '../lib/moderation/join.js';
import { run, sql } from '../lib/utilities/sqlx.js';
import { now } from '../lib/utilities/time.js';

const inside = (m) => ['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && m.is_member);

export default handler('chat_member', async (upd) => {
  const { old_chat_member: old, new_chat_member: next, from } = upd; const u = next.user;
  const c = await ensureCommunity(upd.chat); const p = await platform();
  if (!c || u.id === p.bot_id) return;
  await forgetMember(c.id, u.id);
  // Роли: изменения администраторов видны сразу, без ожидания синхронизации.
  if (isTgAdmin(next) && !u.is_bot) {
    await run(sql`INSERT INTO community_admins (chat_id, user_id, tg_status, updated_at) VALUES (${c.id}, ${u.id}, ${next.status}, ${now()})
      ON CONFLICT(chat_id, user_id) DO UPDATE SET tg_status = excluded.tg_status, updated_at = excluded.updated_at`);
    if (next.status === 'creator') await run(sql`UPDATE communities SET owner_id = ${u.id} WHERE chat_id = ${c.id}`);
  } else if (isTgAdmin(old)) await run(sql`DELETE FROM community_admins WHERE chat_id = ${c.id} AND user_id = ${u.id}`);
  if (isTgAdmin(old) !== isTgAdmin(next)) await audit(c.id, { op: isTgAdmin(next) ? 'admin_added' : 'admin_removed', actor: from?.id, target: String(u.id) });
  if (c.status === 'suspended') return;

  // Ограничения других администраторов запоминаем, чтобы позднее не снять их автоматически.
  if (from && from.id !== p.bot_id && from.id !== u.id) {
    const ext = next.status === 'kicked' && old.status !== 'kicked' ? 'ban' : next.status === 'restricted' && next.can_send_messages === false ? 'mute' : null;
    if (ext) {
      await run(sql`UPDATE restrictions SET active = 0 WHERE chat_id = ${c.id} AND user_id = ${u.id} AND kind = ${ext} AND active = 1`);
      await run(sql`INSERT INTO restrictions (chat_id, user_id, kind, source, until, issued_by, active, created_at) VALUES (${c.id}, ${u.id}, ${ext}, 'external', ${next.until_date || null}, ${from.id}, 1, ${now()})`);
      await audit(c.id, { op: ext, actor: from.id, target: String(u.id), reason: 'telegram' });
    } else if (old.status === 'kicked' || old.status === 'restricted') {
      await run(sql`UPDATE restrictions SET active = 0 WHERE chat_id = ${c.id} AND user_id = ${u.id} AND active = 1`);
    }
  }
  if (!inside(old) && inside(next)) await onJoin(c, u, upd.date);
  else if (inside(old) && !inside(next)) await onLeave(c, u, upd.date, { removed: next.status === 'kicked' });
});
