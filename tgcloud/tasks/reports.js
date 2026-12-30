// Расписание: каждый час. Отчёты сообществам, у которых наступил выбранный местный час.
import { tasks } from 'sdk';
import { task } from '../lib/core/runtime.js';
import { runReports } from '../lib/analytics/report.js';

export default task('reports', async ({ cursor = Number.MIN_SAFE_INTEGER }) => {
  const next = await runReports(cursor);
  if (next !== null) await tasks.enqueue('reports', { cursor: next });
});
