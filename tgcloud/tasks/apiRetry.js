// Ограниченный повтор операций Bot API после flood control (429).
import { task } from '../lib/core/runtime.js';
import { tryApi, RETRYABLE } from '../lib/core/telegram.js';
import { now } from '../lib/utilities/time.js';

export default task('apiRetry', async ({ method, params, attempt }) => {
  if (!RETRYABLE.includes(method)) return;
  if (params.until_date && params.until_date < now() + 30) return; // срок истёк: меньше 30 с Telegram считает «навсегда»
  await tryApi(method, params, { attempt, place: 'apiRetry' });
});
