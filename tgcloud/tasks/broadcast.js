// Системное уведомление администраторам, которые начали диалог и включили уведомления.
import { tasks } from 'sdk';
import { task } from '../lib/core/runtime.js';
import { tryApi } from '../lib/core/telegram.js';
import { all, run, claim, sql } from '../lib/utilities/sqlx.js';
import { now } from '../lib/utilities/time.js';

export default task('broadcast', async ({ id, texts, cursor = 0 }) => {
  const rows = await all(sql`SELECT u.id, u.lang FROM users u WHERE u.notify_opt_in = 1 AND u.started = 1 AND u.id > ${cursor}
    AND EXISTS (SELECT 1 FROM community_admins a WHERE a.user_id = u.id) ORDER BY u.id LIMIT 25`);
  for (const u of rows) {
    // Ключ на получателя: повторная задача не отправит сообщение второй раз.
    if (await claim(`bc:${id}:${u.id}`)) {
      const r = await tryApi('sendMessage', { chat_id: u.id, text: texts[u.lang] || texts.ru || texts.uz || texts.en });
      if (!r.ok && r.retryAfter) {
        await run(sql`DELETE FROM processed_events WHERE key = ${`bc:${id}:${u.id}`}`);
        await tasks.enqueue('broadcast', { id, texts, cursor }, { delay: r.retryAfter + 1 }); return;
      }
    }
    cursor = u.id;
  }
  if (rows.length === 25) await tasks.enqueue('broadcast', { id, texts, cursor }, { delay: 1 });
  else console.log('broadcast finished', id, now());
});
