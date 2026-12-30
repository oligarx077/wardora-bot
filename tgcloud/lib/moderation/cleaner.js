// Удаление служебных сообщений и команд.
import { mod, hasRight } from '../core/community.js';
import { deleteNow, scheduleDelete } from './sanctions.js';
import { bump } from '../analytics/stats.js';

export async function cleanService(c, m, type) {
  const { on, cfg } = mod(c, 'cleaner');
  // created/migrate: Telegram не разрешает удалять сообщения о создании — не пытаемся.
  if (!on || ['created', 'migrate'].includes(type) || !cfg[type] || !hasRight(c, 'can_delete_messages')) return false;
  if (cfg.delay) await scheduleDelete(c.id, m.message_id, cfg.delay);
  else if (await deleteNow(c.id, [m.message_id])) await bump(c, 'deleted');
  return true;
}
export async function cleanCommand(c, m) {
  const { on, cfg } = mod(c, 'cleaner');
  if (on && cfg.commands && hasRight(c, 'can_delete_messages')) await deleteNow(c.id, [m.message_id]);
}
/** Ответ бота на команду исчезает через настроенное время. */
export async function expireReply(c, result, seconds = null) {
  const { on, cfg } = mod(c, 'cleaner');
  const ttl = seconds ?? (on ? cfg.replies_delete : 0);
  if (ttl && result?.ok) await scheduleDelete(c.id, result.result.message_id, ttl);
}
