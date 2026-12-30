// Обработка сообщений групп: служебные → команды → модерация → автоответы → учёт.
import { platform } from '../core/platform.js';
import { ensureCommunity, migrateCommunity } from '../core/lifecycle.js';
import { mod } from '../core/community.js';
import { analyze, serviceType } from '../moderation/content.js';
import { cleanService, cleanCommand } from '../moderation/cleaner.js';
import { moderate } from '../moderation/pipeline.js';
import { onJoin, onLeave } from '../moderation/join.js';
import { parseCommand, runCommand } from '../moderation/commands.js';
import { autoRespond } from '../publishing/responses.js';
import { trackMessage } from '../analytics/stats.js';

export async function onGroupMessage(m) {
  if (m.migrate_to_chat_id) return migrateCommunity(m.chat.id, m.migrate_to_chat_id);
  if (m.migrate_from_chat_id) return migrateCommunity(m.migrate_from_chat_id, m.chat.id);
  const c = await ensureCommunity(m.chat);
  if (!c || c.status === 'suspended' || c.status === 'left') return null;
  const p = await platform(); const service = serviceType(m);
  if (service) {
    if (m.new_chat_members) for (const u of m.new_chat_members) if (u.id !== p.bot_id) await onJoin(c, u, m.date);
    if (m.left_chat_member && m.left_chat_member.id !== p.bot_id) await onLeave(c, m.left_chat_member, m.date, { removed: m.from?.id !== m.left_chat_member.id });
    return cleanService(c, m, service);
  }
  const a = analyze(m); const cmd = m.text ? parseCommand(m.text, p.bot_username) : null;
  await trackMessage(c, m, a);
  // Команда не освобождает от проверки: иначе «/x реклама» обходила бы фильтры.
  if (await moderate(c, m, a)) return null;
  if (cmd) {
    if (!(await runCommand(c, m, cmd))) await autoRespond(c, m, cmd.name);
    return cleanCommand(c, m);
  }
  return autoRespond(c, m);
}
export async function onGroupEdit(m) {
  const c = await ensureCommunity(m.chat);
  if (!c || c.status !== 'active' || !mod(c, 'antispam').cfg.check_edits) return;
  await moderate(c, m, analyze(m), { edited: true });
}
