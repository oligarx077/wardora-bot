// Локальный просмотр Mini App: реальные endpoints поверх имитации SDK и тестовых данных.
//   npm run preview  →  http://localhost:8787/?user=1&theme=dark
// Данные живут только в памяти и никогда не попадают в развёртывание.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fresh, connect, say, pm, press, call, enable, join, user, telegram, SUPER, ts } from './world.js';
import { db, runTasks, advance } from './sdk.js';
import { addEntry } from '../../tgcloud/lib/core/community.js';
import { saveResponse } from '../../tgcloud/lib/publishing/responses.js';

const C = -1001234567890; const CH = -1009876543210;
export async function seed() {
  await fresh(); await pm(1, '/start'); await press(1, 'l:ru'); await connect(C, { title: 'IT Community Tashkent', username: 'itcommunity_demo', bot: { can_delete_messages: true, can_restrict_members: true, can_invite_users: true } }); await connect(CH, { type: 'channel', title: 'IT HELPER News' }); await connect(-55, { type: 'group', title: 'Loyiha guruhi' });
  await call('community', 1, { chatId: C, action: 'profile', value: 'standard' }); for (const v of ['реклам*', 'spam.example']) await addEntry(C, v.includes('.') ? 'block_domain' : 'keyword', v); await enable(C, 'responses'); await saveResponse(C, { trigger: 'contains', pattern: 'расписание', text: 'Встречи по <b>четвергам</b> в 19:00.' });
  const names = ['Aziz', 'Malika', 'Сергей', 'Dilnoza', 'Тимур', 'Jasur', 'Анна', 'Bekzod'];
  advance(-9 * 86400); for (let d = 0; d < 9; d++) { for (let i = 0; i < 9 + ((d * 7) % 13); i++) { const u = 20 + (i % 8); advance(1500); const from = user(u, { first_name: names[u - 20], username: `demo_user${u}` }); telegram.chats.get(C).members.set(u, telegram.chats.get(C).members.get(u) ?? { status: 'member', name: names[u - 20] }); await say(C, u, `Сообщение ${d}-${i}`, { from }); } if (d % 2) await join(C, 40 + d); if (d === 3 || d === 7) await say(C, 27, 'Казино 1xbet промокод', { from: user(27, { first_name: 'Bekzod' }) }); if (d === 5) await say(C, 26, 't.me/foreign_channel', { from: user(26, { first_name: 'Анна' }) }); advance(86400 - 1500 * (9 + ((d * 7) % 13))); }
  await db.run('UPDATE communities SET created_at = created_at - 777600'); await db.run('UPDATE communities SET updated_at = 1'); const m = await say(C, 24, 'Спорное сообщение', { from: user(24, { first_name: 'Тимур' }) }); await say(C, 21, '/report', { reply_to_message: m }); await press(21, 'rc:1:insult', { id: C, type: 'supergroup' });
  for (const [text, h, r] of [['Дайджест недели: что нового в Telegram Serverless', 5, 'weekly'], ['Митап в четверг: регистрация открыта', 50, 'none']]) { const p = await call('posts', 1, { action: 'create' }); await call('posts', 1, { action: 'save', id: p.id, targets: [CH, C], patch: { text, repeat: r } }); await call('posts', 1, { action: 'schedule', id: p.id, at: new Date((ts() + h * 3600 + 18000) * 1000).toISOString().slice(0, 16) }); }
  const p = await call('posts', 1, { action: 'create' }); await call('posts', 1, { action: 'save', id: p.id, targets: [CH], patch: { text: 'Мы запустили нового бота' } }); await call('posts', 1, { action: 'publish', id: p.id }); await runTasks(); await call('media', 1, { action: 'saveBookmark', url: 'https://youtu.be/dQw4w9WgXcQ' });
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }; const root = path.resolve(import.meta.dirname, '../../miniapp');
const stub = (q) => `const l={};const dark=${JSON.stringify(q.get('theme') === 'dark')};window.Telegram={WebApp:{initData:'x',initDataUnsafe:{user:{language_code:'ru'}},colorScheme:dark?'dark':'light',ready(){},expand(){},onEvent(){},setHeaderColor(){},setBackgroundColor(){},isVersionAtLeast:()=>true,BackButton:{show(){},hide(){},onClick(f){window.__back=f}},openTelegramLink(u){window.__link=u},openLink(u){window.__link=u},Serverless:{call(n,i,cb){fetch('/api/'+n+'?user=${Number(q.get('user') ?? 1)}',{method:'POST',body:JSON.stringify(i)}).then(r=>r.json()).then(r=>r&&r.error?cb({message:r.message,type:'ENDPOINT_ERROR',parameters:{code:r.error}}):cb(null,r))}}}};`;
export const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const name = u.pathname.match(/^\/api\/([A-Za-z_]\w*)$/)?.[1];
  if (name) { let b = ''; for await (const c of req) b += c; const out = await call(name, Number(u.searchParams.get('user')), JSON.parse(b || '{}')); res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(out)); }
  if (u.pathname === '/stub.js') { res.setHeader('content-type', 'text/javascript'); return res.end(stub(u.searchParams)); }
  const f = path.join(root, u.pathname === '/' ? 'index.html' : path.normalize(u.pathname)); if (!f.startsWith(root) || !fs.existsSync(f)) { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', TYPES[path.extname(f)] ?? 'application/octet-stream'); let body = fs.readFileSync(f); if (f.endsWith('index.html')) body = String(body).replace('https://telegram.org/js/telegram-web-app.js', `/stub.js${u.search}`); return res.end(body);
});
if (process.argv[1] === import.meta.filename) { await seed(); const port = Number(process.env.PORT ?? 8787); server.listen(port, () => console.log(`http://localhost:${port}/?user=1  (владелец платформы: ?user=${SUPER}, тёмная тема: &theme=dark)`)); }
