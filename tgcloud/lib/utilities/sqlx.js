// Тонкая обёртка над db: только документированные db.run/all/get и тег sql.
// Значения всегда передаются связанными параметрами — подстановки строк нет.
import { db } from 'sdk';
import { sql } from 'sdk/db';

export { sql };
export const all = (q) => db.all(q);
export const one = (q) => db.get(q);
export const run = (q) => db.run(q);

/** Список для IN (...): вложенные фрагменты sql, каждый элемент — параметр. */
export const inList = (values) =>
  values.reduce((acc, v) => (acc ? sql`${acc}, ${v}` : sql`${v}`), null) ?? sql`NULL`;

export const parse = (value, fallback = null) => {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return fallback; }
};

/**
 * Атомарно «занимает» ключ события. true — мы первые; false — уже обработано.
 * Основа идемпотентности санкций, отчётов и миграций.
 */
export async function claim(key) {
  const res = await run(sql`INSERT INTO processed_events (key, created_at)
    VALUES (${String(key)}, ${Math.floor(Date.now() / 1000)}) ON CONFLICT(key) DO NOTHING RETURNING key`);
  return res.rows.length > 0;
}
