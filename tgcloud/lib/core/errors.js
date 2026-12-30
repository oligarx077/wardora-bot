// Централизованный журнал технических ошибок. Секреты и тексты сообщений не пишем.
import { run, sql } from '../utilities/sqlx.js';
import { cut } from '../utilities/text.js';
import { now } from '../utilities/time.js';

/** Ожидаемый отказ: код переводится в словарях как e.<code>. */
export class AppError extends Error {
  constructor(code, params = {}) { super(code); this.name = 'AppError'; this.code = code; this.params = params; }
}
export const redact = (s) => String(s ?? '')
  .replace(/\b(app)?\d{5,}:[A-Za-z0-9_-]{20,}/g, '[token]')
  .replace(/(hash|signature|secret|token)=[^&\s]+/gi, '$1=[hidden]');

export async function logError(place, err, chatId = null) {
  const message = cut(redact(err?.description ?? err?.message ?? err), 500);
  console.error(`[${place}]`, message);
  try {
    await run(sql`INSERT INTO error_logs (place, code, message, chat_id, created_at)
      VALUES (${cut(place, 80)}, ${String(err?.type ?? err?.code ?? err?.name ?? '')}, ${message}, ${Number.isInteger(chatId) ? chatId : null}, ${now()})`);
  } catch (e) { console.error('error_logs unavailable', redact(e?.message)); }
}
