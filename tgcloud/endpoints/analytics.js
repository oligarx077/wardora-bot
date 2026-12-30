import { endpoint } from '../lib/core/runtime.js';
import { authorize } from '../lib/core/access.js';
import { AppError } from '../lib/core/errors.js';
import { tryApi } from '../lib/core/telegram.js';
import { isDay } from '../lib/utilities/time.js';
import { overview, period } from '../lib/analytics/stats.js';
import { exportCsv } from '../lib/analytics/report.js';

export default endpoint('analytics', async ({ chatId, name = '7d', from, to, exportFile }, { user, lang }) => {
  const { c } = await authorize(chatId, user.id, 'stats', { allowInactive: true });
  if (name === 'custom' && !(isDay(from) && isDay(to) && from <= to && Date.parse(to) - Date.parse(from) <= 366 * 86400000)) throw new AppError('bad_period');
  const p = period(name, c.tz, from, to);
  if (exportFile) { const r = await exportCsv(c, p, user.id, lang); if (!r.ok) throw new AppError(r.code === 403 ? 'start_bot' : 'tg_error', { text: r.error }); return { sent: true }; }
  const n = c.status === 'active' ? await tryApi('getChatMemberCount', { chat_id: c.id }) : { ok: false };
  return overview(c, p, { members: n.ok ? n.result : null });
}, { perMinute: 40 });
