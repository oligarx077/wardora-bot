import { endpoint } from '../lib/core/runtime.js';
import { authorize } from '../lib/core/access.js';
import { listReports, handleReport, messageLink } from '../lib/moderation/reports.js';

export default endpoint('reports', async ({ chatId, action, id, status = null, before = null }, { user }) => {
  const { c } = await authorize(chatId, user.id, 'reports');
  if (action) await handleReport(id, user.id, action, c.id);
  const rows = await listReports(c.id, { status, before, limit: 30 });
  return { items: rows.map((r) => ({ ...r, link: messageLink(c, r.message_id) })) };
});
