// Локальная имитация SDK по документации core.telegram.org/bots/serverless:
// настоящий SQLite (node:sqlite), атомарные cache/kv, очередь задач, модель Bot API.
import { DatabaseSync } from 'node:sqlite';
import { telegram } from './telegram.js';

// ── sql / DSL схемы ──────────────────────────────────────────────────────────
class Sql { constructor(parts, values) { this.parts = parts; this.values = values; } }
class Raw { constructor(text) { this.text = text; } }
export const sql = (strings, ...values) => new Sql([...strings], values);
sql.raw = (t) => new Raw(String(t));
function compile(q, out = { text: '', params: {}, n: 0 }) {
  q.parts.forEach((p, i) => {
    out.text += p; if (i >= q.values.length) return;
    const v = q.values[i];
    if (v instanceof Sql) compile(v, out);
    else if (v instanceof Raw) out.text += v.text;
    else if (v?.isColumn) out.text += `"${v.name}"`;
    else {
      if (v === undefined) throw new TypeError(`undefined в параметре SQL: …${out.text.slice(-80)}`);
      if (v !== null && !['string', 'number', 'boolean', 'bigint'].includes(typeof v) && !(v instanceof Uint8Array)) throw new TypeError(`Недопустимый параметр SQL: ${typeof v}`);
      const k = `:p${++out.n}`; out.text += k; out.params[k] = typeof v === 'boolean' ? Number(v) : v;
    }
  });
  return out;
}
const column = (type) => (name, opts = {}) => {
  const c = { isColumn: true, name, type, mode: opts.mode, sql: '' };
  Object.assign(c, {
    primaryKey: (o = {}) => { c.sql += ` PRIMARY KEY${o.autoIncrement ? ' AUTOINCREMENT' : ''}`; return c; }, notNull: () => { c.sql += ' NOT NULL'; return c; }, unique: () => { c.sql += ' UNIQUE'; return c; },
    default: (v) => { c.sql += ` DEFAULT ${v instanceof Sql ? v.parts.join('') : typeof v === 'boolean' ? Number(v) : typeof v === 'number' ? v : `'${typeof v === 'string' ? v : JSON.stringify(v)}'`}`; return c; },
    references: () => { throw new Error('references() не поддерживается платформой'); },
  });
  return c;
};
export const integer = column('INTEGER'); export const text = column('TEXT'); export const boolean = column('INTEGER'); export const json = column('TEXT');
const idx = (uniq) => (name) => ({ on: (...cols) => { const d = { ddl: (t) => `CREATE ${uniq ? 'UNIQUE ' : ''}INDEX ${name} ON ${t} (${cols.map((c) => c.name).join(', ')})` }; return d; } });
export const index = idx(false); export const uniqueIndex = idx(true);
export const primaryKey = ({ columns }) => ({ inline: `PRIMARY KEY (${columns.map((c) => c.name).join(', ')})` });
export const table = (name, cols, extras) => ({ isTable: true, name, cols, extras: extras ? Object.values(extras(cols)) : [] });

let conn;
export function resetDatabase(schema) {
  conn?.close(); conn = new DatabaseSync(':memory:');
  for (const t of Object.values(schema)) {
    if (!t.isTable) continue;
    conn.exec(`CREATE TABLE ${t.name} (${[...Object.values(t.cols).map((c) => `${c.name} ${c.type}${c.sql}`), ...t.extras.filter((e) => e.inline).map((e) => e.inline)].join(', ')})`);
    for (const e of t.extras) if (e.ddl) conn.exec(e.ddl(t.name));
  }
}
const exec = (q, params = {}) => { const c = q instanceof Sql ? compile(q) : { text: q, params }; return [conn.prepare(c.text), c.params]; };
const wrap = (fn) => async (q, p) => { const [s, params] = exec(q, p); return fn(s, params); };
const plainRow = (r) => (r ? { ...r } : null);
export const db = {
  all: wrap((s, p) => s.all(p).map(plainRow)), get: wrap((s, p) => plainRow(s.get(p))),
  run: wrap((s, p) => { if (s.columns().length) { const rows = s.all(p).map(plainRow); return { rowsAffected: rows.length, lastInsertRowid: 0, rows }; } const r = s.run(p); return { rowsAffected: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid), rows: [] }; }),
};
export default db;
export const queryPlan = async (q) => { const c = compile(q); return conn.prepare(`EXPLAIN QUERY PLAN ${c.text}`).all(c.params).map((r) => r.detail); };

// ── Часы, cache, kv ──────────────────────────────────────────────────────────
const realNow = Date.now.bind(Date); let shift = 0;
Date.now = () => realNow() + shift;
export const advance = (seconds) => { shift += seconds * 1000; };
export class CacheError extends Error {} export class KvError extends Error {}
function store() {
  const map = new Map();
  const check = (k) => { if (typeof k !== 'string') throw new TypeError('key'); if (!/^[A-Za-z0-9_\-.:/]{1,128}$/.test(k)) throw Object.assign(new KvError(`INVALID_REQUEST ${k}`), { type: 'INVALID_REQUEST' }); };
  const val = (v) => { if (v === null || v === undefined) throw new TypeError('null нельзя хранить'); const s = JSON.stringify(v); if (s.length > 65536) throw Object.assign(new KvError('LIMIT_EXCEEDED'), { type: 'LIMIT_EXCEEDED' }); return s; };
  const ttlOf = (o) => { if (o?.ttl === undefined) return Infinity; if (!Number.isInteger(o.ttl) || o.ttl < 1 || o.ttl > 2592000) throw Object.assign(new KvError(`LIMIT_EXCEEDED ttl ${o.ttl}`), { type: 'LIMIT_EXCEEDED' }); return Date.now() + o.ttl * 1000; };
  const live = (k) => { check(k); const e = map.get(k); if (e && e.exp <= Date.now()) { map.delete(k); return null; } return e ?? null; };
  return {
    clear: () => map.clear(), async get(k) { const e = live(k); return e ? JSON.parse(e.v) : null; },
    async set(k, v, o) { check(k); map.set(k, { v: val(v), exp: ttlOf(o) }); return true; }, async add(k, v, o) { if (live(k)) return false; map.set(k, { v: val(v), exp: ttlOf(o) }); return true; },
    async delete(k) { const had = !!live(k); map.delete(k); return had; },
    async incr(k, d = 1, o = {}) { const e = live(k); const n = (e ? JSON.parse(e.v) : 0) + d; if (!Number.isInteger(n)) throw new KvError('NOT_A_NUMBER'); map.set(k, { v: JSON.stringify(n), exp: e ? e.exp : ttlOf(o) }); return n; },
  };
}
export const cache = store(); export const kv = store();

// ── Задачи ───────────────────────────────────────────────────────────────────
export class TaskError extends Error {}
export const queue = []; export const taskState = { fail: false };
const at = () => Math.floor(Date.now() / 1000);
export const tasks = { async enqueue(name, input = {}, o = {}) {
  if (taskState.fail) throw Object.assign(new TaskError('LIMIT_EXCEEDED'), { type: 'LIMIT_EXCEEDED' });
  if (o.delay !== undefined && (!Number.isInteger(o.delay) || o.delay < 0 || o.delay > 86400)) throw new TypeError(`delay ${o.delay}`);
  queue.push({ name, input: JSON.parse(JSON.stringify(input)), runAt: at() + (o.delay ?? 0) });
} };
/** Выполняет наступившие задачи, как это делает платформа. */
export async function runTasks(limit = 100) {
  for (let i = 0; i < limit; i++) { const k = queue.findIndex((t) => t.runAt <= at()); if (k < 0) return; const [t] = queue.splice(k, 1); await (await import(`../../tgcloud/tasks/${t.name}.js`)).default(t.input, { task: { name: t.name } }); }
}

// ── Bot API ──────────────────────────────────────────────────────────────────
export class BotApiError extends Error { constructor(method, code, description, parameters = {}) { super(description); Object.assign(this, { method, code, description, parameters }); } }
export class EndpointError extends Error { constructor(d, p = {}) { super(d); this.description = d; this.parameters = p; } }
export class InputFile { constructor(bytes, name, o) { Object.assign(this, { bytes, name, ...o }); } }
export const api = new Proxy({}, { get: (_, method) => async (params = {}) => telegram.call(method, params, BotApiError) });
