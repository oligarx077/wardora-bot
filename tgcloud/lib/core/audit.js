// Журнал действий. Полные тексты сообщений не сохраняются — только причины и ссылки на объекты.
import { run, sql } from '../utilities/sqlx.js';
import { cut, esc } from '../utilities/text.js';
import { now } from '../utilities/time.js';
import { getCommunity } from './community.js';
import { send } from './telegram.js';
import { t } from '../localization/index.js';

// Массовые технические события не пересылаются в чат журнала (лимит 20 сообщений в минуту).
const QUIET = new Set(['delete', 'observe', 'suspicious', 'clean']);

export async function audit(chatId, { op, actor = null, target = null, reason = null, result = 'ok' }) {
  await run(sql`INSERT INTO audit_logs (chat_id, actor_id, op, target, reason, result, created_at)
    VALUES (${chatId}, ${actor}, ${op}, ${target === null ? null : cut(target, 100)}, ${reason === null ? null : cut(reason, 300)}, ${cut(result, 200)}, ${now()})`);
  if (QUIET.has(op)) return;
  const c = await getCommunity(chatId);
  if (!c?.logChatId || c.status !== 'active') return;
  const l = c.notifyLang;
  await send(c.logChatId, [
    `🧾 <b>${t(l, `op.${op}`)}</b> · ${esc(c.title)}`,
    `${t(l, 'audit.actor')}: ${actor ? `<a href="tg://user?id=${actor}">${actor}</a>` : t(l, 'audit.auto')}`,
    target ? `${t(l, 'audit.target')}: <code>${esc(target)}</code>` : '',
    reason ? `${t(l, 'reason')}: ${esc(cut(reason, 300))}` : '',
    result !== 'ok' ? `${t(l, 'audit.result')}: ${esc(cut(result, 200))}` : '',
  ].filter(Boolean).join('\n'), { disable_notification: true });
}
