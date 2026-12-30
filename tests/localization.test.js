import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DICTS } from '../tgcloud/lib/localization/index.js';
import { MODULES, LIST_KINDS, PROFILES } from '../tgcloud/lib/core/registry.js';
import { RIGHTS } from './support/keys.js';
const { uz, ru, en } = DICTS; const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
test('словари совпадают по ключам, переменным и тегам', () => {
  for (const [l, d] of [['ru', ru], ['en', en]]) { assert.deepEqual(Object.keys(d), Object.keys(uz), l); for (const k of Object.keys(uz)) { assert.equal(vars(d[k]), vars(uz[k]), `${l}: ${k}`); assert.ok(d[k].trim(), k); assert.equal((d[k].match(/<\/?\w+>/g) ?? []).length, (uz[k].match(/<\/?\w+>/g) ?? []).length, `теги ${l}: ${k}`); } }
});
test('профиль бота: лимиты Bot API и чужие товарные знаки', () => {
  for (const [l, d] of Object.entries(DICTS)) {
    for (const [k, max] of [['bot.name', 64], ['bot.short', 120], ['bot.description', 512]]) { assert.ok(d[k].length <= max, `${l}: ${k} ${d[k].length}`); assert.doesNotMatch(d[k], /telegram/i, `${l}: ${k}`); }
    for (const k of Object.keys(d).filter((x) => x.startsWith('cmd.'))) assert.ok(d[k].length <= 256, k);
  }
});
test('узбекский — латиница', () => { for (const [k, v] of Object.entries(uz)) assert.ok(!/[а-яёўқғҳ]/i.test(v.replace(/реклам\*/, '')), k); });
test('у каждого модуля, поля, списка и права есть подпись', () => {
  const need = [...MODULES.flatMap((m) => [`m.${m.id}`, `d.${m.id}`, ...m.fields.map((f) => f.label ?? `f.${m.id}.${f.key}`), ...m.fields.flatMap((f) => (f.type === 'select' ? f.options.map((o) => `o.${o}`) : [])), ...m.needs.map((r) => `right.${r}`)]), ...LIST_KINDS.flatMap((k) => [`lk.${k}`, `lh.${k}`]), ...Object.keys(PROFILES).flatMap((p) => [`prof.${p}`, `prof.${p}.d`]), ...RIGHTS];
  assert.deepEqual(need.filter((k) => !(k in uz)), []);
});
test('все ключи из кода существуют', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const miss = new Set();
  for (const f of [...walk('tgcloud'), ...walk('miniapp')].filter((x) => x.endsWith('.js') && !x.includes('localization/'))) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/\b(?:t|plain)\([\w.?]+(?: \?\? [\w.]+)?, '([^']+)'/g)) if (!(m[1] in uz)) miss.add(`${f}: ${m[1]}`);
    for (const m of s.matchAll(/\bT\('([^']+)'/g)) if (!(m[1] in uz)) miss.add(`${f}: ${m[1]}`);
    for (const m of s.matchAll(/AppError\('(\w+)'/g)) if (!(`e.${m[1]}` in uz)) miss.add(`${f}: e.${m[1]}`);
    for (const m of s.matchAll(/\bop: '(\w+)'/g)) if (!(`op.${m[1]}` in uz)) miss.add(`${f}: op.${m[1]}`);
  }
  assert.deepEqual([...miss], []);
});
