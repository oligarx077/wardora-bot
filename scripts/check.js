// Статическая проверка: правила среды Telegram Serverless, конфигурация, секреты.
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..'); const errors = [];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(path.join(root, 'tgcloud')); const fail = (f, m) => errors.push(`${path.relative(root, f)}: ${m}`);
const SDK = new Set(['sdk', 'sdk/db', 'sdk/api', 'sdk/fetch', 'sdk/cache', 'sdk/kv', 'sdk/tasks']);
const BANNED = [[/\bprocess\./, 'process'], [/\bBuffer\b/, 'Buffer'], [/\brequire\(/, 'require'], [/\bset(Timeout|Interval)\(/, 'таймеры'], [/\bfetch\(/, 'внешние запросы запрещены ТЗ'], [/\bnew URL\(/, 'URL не документирован'], [/\bIntl\./, 'Intl не документирован'], [/\bTextEncoder\b/, 'TextEncoder не документирован'], [/\bimport\(/, 'динамический import']];
for (const f of files) {
  const rel = path.relative(path.join(root, 'tgcloud'), f).split(path.sep).join('/');
  if (!/^(schema\.js|lib\/.+\.js|(handlers|endpoints|tasks)\/[A-Za-z_]\w*\.js)$/.test(rel)) fail(f, 'файл не будет развёрнут');
  const src = fs.readFileSync(f, 'utf8'); const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  for (const [, spec] of code.matchAll(/\bfrom\s+'([^']+)'/g)) {
    if (SDK.has(spec)) continue;
    if (!/^\.\.?\/.*\.js$/.test(spec)) { fail(f, `недопустимый импорт ${spec}`); continue; }
    const target = path.resolve(path.dirname(f), spec);
    if (!target.startsWith(path.join(root, 'tgcloud')) || !fs.existsSync(target)) fail(f, `импорт не найден: ${spec}`);
  }
  if (!rel.startsWith('lib/localization/')) for (const [re, why] of BANNED) if (re.test(code)) fail(f, `недопустимо в среде: ${why}`);
  if (/\b\d{8,}:[A-Za-z0-9_-]{30,}\b/.test(src)) fail(f, 'похоже на токен');
  if (/^(handlers|endpoints|tasks)\//.test(rel) && !/export default/.test(src)) fail(f, 'нет export default');
}
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'tgcloud.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
for (const [name, s] of Object.entries(cfg.schedules)) if (!fs.existsSync(path.join(root, 'tgcloud/tasks', `${s.task}.js`))) errors.push(`расписание ${name}: нет задачи ${s.task}`);
for (const f of walk(path.join(root, 'miniapp')).filter((x) => /\.(html|js|css)$/.test(x))) {
  const src = fs.readFileSync(f, 'utf8');
  for (const [u] of src.matchAll(/(?:src|href)="https?:\/\/[^"]+"|url\(['"]?https?:[^)]+\)|@import[^;]+/g)) if (!u.includes('https://telegram.org/js/telegram-web-app.js') && !u.startsWith('href="https://t.me/')) fail(f, `внешний ресурс ${u}`);
  if (/\.innerHTML\s*=|insertAdjacentHTML|document\.write/.test(src)) fail(f, 'вставка HTML-строк (риск XSS)');
}
if (fs.readFileSync(path.join(root, 'miniapp/privacy.html'), 'utf8').includes('SUPPORT_USERNAME')) errors.push('miniapp/privacy.html: укажите контакт для обращений вместо SUPPORT_USERNAME');
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`Проверено файлов: ${files.length}. Нарушений нет.`);
