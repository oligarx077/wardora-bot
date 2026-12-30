import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, connect, say, exists, press, telegram, enable, dispatch, user, ts, join, BOT_ID } from './support/world.js';
import { db, advance, runTasks, queue, taskState } from './support/sdk.js';
import { setModule, addEntry, getCommunity } from '../tgcloud/lib/core/community.js';
import { warnCount } from '../tgcloud/lib/moderation/sanctions.js';
const C = -1001; const status = (id, chat = C) => telegram.chats.get(chat).members.get(id);
const n = async (q) => (await db.get(q)).n; const errors = () => db.all('SELECT place, message FROM error_logs');
beforeEach(async () => { await fresh(); await connect(C); await setModule(C, 'cleaner', { enabled: true }); });

test('служебные сообщения: удаляются только включённые типы', async () => {
  const a = await say(C, 5, null, { new_chat_members: [user(5)] }); assert.equal(exists(C, a), false);
  const b = await say(C, 1, null, { new_chat_title: 'X' }); assert.equal(exists(C, b), true);
  await enable(C, 'cleaner', { title: true, delay: 120 }); const d = await say(C, 1, null, { new_chat_title: 'Y' }); assert.equal(exists(C, d), true);
  advance(121); await runTasks(); assert.equal(exists(C, d), false);
});
test('спам удаляется, предупреждение одно даже при повторной доставке', async () => {
  await enable(C, 'antispam'); await addEntry(C, 'keyword', 'ругань');
  const m = await say(C, 5, 'сплошная ругань'); assert.equal(exists(C, m), false); assert.equal(await warnCount(C, 5), 1);
  await dispatch('message', m); assert.equal(await warnCount(C, 5), 1); assert.deepEqual(await errors(), []);
});
test('одно обновление с тем же update_id обрабатывается один раз', async () => { const m = { message_id: 9001, date: ts(), chat: { id: C, type: 'supergroup', title: 'Test' }, from: user(5), text: 'привет' }; await dispatch('message', m, 42); await dispatch('message', m, 42); assert.equal((await db.get('SELECT messages AS n FROM statistics_hourly')).n, 1); });
test('правка разрешённого сообщения на рекламу', async () => {
  await enable(C, 'antispam'); await enable(C, 'antiads'); const m = await say(C, 5, 'Добрый день'); assert.equal(exists(C, m), true);
  await dispatch('edited_message', { ...m, text: 'Казино 1xbet ждёт', edit_date: ts() }); assert.equal(exists(C, m), false); assert.equal(await warnCount(C, 5), 1);
});
test('режим наблюдения: статистика есть, санкций нет', async () => {
  await enable(C, 'antiads'); await setModule(C, 'moderation', { patch: { observe: true } }); const m = await say(C, 5, 'Казино 1xbet'); assert.equal(exists(C, m), true); assert.equal(await warnCount(C, 5), 0);
  assert.equal(await n("SELECT count(*) AS n FROM audit_logs WHERE op = 'observe'"), 1); assert.equal(await n("SELECT value AS n FROM statistics_daily WHERE metric = 'ads'"), 1);
});
test('белые списки, администраторы и согласованная реклама', async () => {
  await enable(C, 'antiads'); await addEntry(C, 'trusted_user', '6'); await addEntry(C, 'allow_channel', '@partner'); await addEntry(C, 'ad_permit', '7', { expiresAt: ts() + 100 });
  for (const m of [await say(C, 6, 't.me/foreign'), await say(C, 5, 't.me/partner'), await say(C, 7, 't.me/foreign'), await say(C, 1, 't.me/foreign')]) assert.equal(exists(C, m), true);
  advance(101); assert.equal(exists(C, await say(C, 7, 't.me/foreign')), false);
});
test('чёрный список пользователей и доменов', async () => { await enable(C, 'antispam'); await addEntry(C, 'blocked_user', '8'); const m = await say(C, 8, 'hi'); assert.equal(exists(C, m), false); assert.equal(status(8).status, 'kicked'); await addEntry(C, 'block_domain', 'https://evil.com/x'); assert.equal(exists(C, await say(C, 5, 'sub.evil.com/a')), false); });
test('массовая рассылка одного текста разными людьми', async () => { await enable(C, 'antispam'); const t = 'Одинаковый длинный текст рассылки'; for (const u of [11, 12]) assert.equal(exists(C, await say(C, u, t)), true); assert.equal(exists(C, await say(C, 13, t)), false); });
test('медиа повторно: file_unique_id', async () => { await enable(C, 'antispam', { w_media: 70 }); const ph = { photo: [{ file_id: 'a', file_unique_id: 'uq' }] }; await say(C, 5, null, ph); await say(C, 5, null, ph); assert.equal(exists(C, await say(C, 5, null, ph)), false); });
test('флуд: лестница, одно окно — одно нарушение, альбом — одно действие', async () => {
  await enable(C, 'antiflood', { messages: 3, same: 50, window: 300 });
  const burst = async () => { for (let i = 0; i < 6; i++) await say(C, 5, `m${i}`); };
  await burst(); assert.equal(await warnCount(C, 5), 1); advance(601); await burst(); assert.equal(status(5).status, 'member'); advance(601); await burst(); assert.equal(status(5).status, 'restricted'); assert.ok(status(5).until_date - ts() <= 601);
  advance(601); for (let i = 0; i < 8; i++) assert.equal(exists(C, await say(C, 6, null, { media_group_id: 'g1', photo: [{ file_id: `f${i}`, file_unique_id: `u${i}` }] })), true); assert.deepEqual(await errors(), []);
});
test('лимит предупреждений: санкция один раз, предупреждения погашены', async () => {
  telegram.chats.get(C).members.set(55555, { status: 'member' }); for (let i = 0; i < 3; i++) await say(C, 1, '/warn@WardoraBot 55555 причина'); assert.equal(status(55555).status, 'restricted'); assert.equal(await warnCount(C, 55555), 0);
  assert.equal(await n("SELECT count(*) AS n FROM restrictions WHERE user_id = 55555 AND kind = 'mute'"), 1);
});
test('сбой санкции не сжигает предупреждения', async () => { telegram.chats.get(C).members.set(55555, { status: 'member' }); telegram.fail.restrictChatMember = [{ code: 400, description: 'oops' }]; for (let i = 0; i < 3; i++) await say(C, 1, '/warn 55555'); assert.equal(await warnCount(C, 55555), 3); });
test('команды: mute, unmute, ban, kick, unwarn, info, pin, purge', async () => {
  const m = await say(C, 5, 'текст'); const re = { reply_to_message: m };
  await say(C, 1, '/mute 10m шум', re); assert.ok(Math.abs(status(5).until_date - ts() - 600) < 3); await say(C, 1, '/unmute', re); assert.equal(status(5).status, 'member');
  await say(C, 1, '/ban 1d', re); assert.equal(status(5).status, 'kicked'); await say(C, 1, '/unban 5', re); assert.equal(status(5).status, 'left');
  const k = await say(C, 6, 'x'); await say(C, 1, '/kick', { reply_to_message: k }); assert.equal(status(6).status, 'left'); await say(C, 1, '/warn 77777'); await say(C, 1, '/unwarn 77777'); assert.equal(await warnCount(C, 77777), 0);
  await say(C, 1, '/pin', { reply_to_message: k }); assert.equal(telegram.of('pinChatMessage').length, 1); await say(C, 1, '/info 77777'); await say(C, 1, '/purge', { reply_to_message: k }); assert.equal(exists(C, k), false); assert.deepEqual(await errors(), []);
  // /start при подключении — без ответа; список команд только по /help.
  telegram.calls = []; await say(C, 1, '/start@WardoraBot'); await say(C, 1, '/start@WardoraBot connect'); await say(C, 5, '/start'); assert.equal(telegram.of('sendMessage').length, 0);
  await say(C, 5, '/help'); await say(C, 5, '/help@WardoraBot'); assert.equal(telegram.of('sendMessage').length, 2); assert.deepEqual(await errors(), []);
});
test('права: участник, модератор без права Telegram, администратор как цель', async () => {
  await say(C, 5, '/ban 66666'); assert.equal(status(66666), undefined);
  telegram.chats.get(C).members.set(2, { status: 'administrator', can_delete_messages: true, can_restrict_members: false }); await say(C, 2, '/ban 66666'); assert.equal(status(66666), undefined);
  await say(C, 1, '/ban 22222', { reply_to_message: { from: user(2), message_id: 1, date: ts() } }); assert.equal(status(2).status, 'administrator');
});
test('анонимный администратор не может выполнять команды', async () => { await say(C, 1087968824, '/ban 66666', { sender_chat: { id: C } }); assert.equal(status(66666), undefined); });
test('чужое позднее ограничение не снимается без force', async () => {
  const m = await say(C, 5, 'x'); const re = { reply_to_message: m }; await say(C, 1, '/mute 10m', re); const later = { status: 'restricted', is_member: true, can_send_messages: false, until_date: ts() + 99999 }; telegram.chats.get(C).members.set(5, later);
  await dispatch('chat_member', { chat: { id: C, type: 'supergroup', title: 'Test' }, from: user(3), date: ts(), old_chat_member: { status: 'restricted', is_member: true, user: user(5) }, new_chat_member: { ...later, user: user(5) } });
  await say(C, 1, '/unmute', re); assert.equal(status(5).status, 'restricted'); await say(C, 1, '/unmute force', re); assert.equal(status(5).status, 'member');
});
test('прежние частичные ограничения возвращаются', async () => { telegram.chats.get(C).members.set(5, { status: 'restricted', is_member: true, can_send_messages: true, can_send_photos: false, until_date: 0 }); const m = await say(C, 5, 'x'); await say(C, 1, '/mute 10m', { reply_to_message: m }); await say(C, 1, '/unmute', { reply_to_message: m }); assert.equal(status(5).can_send_photos, false); assert.equal(status(5).can_send_messages, true); });
test('/lock и /unlock восстанавливают прежние права; /lock 1h снимается сам', async () => {
  const before = structuredClone(telegram.chats.get(C).permissions); await say(C, 1, '/lock'); assert.equal(telegram.chats.get(C).permissions.can_send_messages, false); await say(C, 1, '/lock'); await say(C, 1, '/unlock'); assert.deepEqual(telegram.chats.get(C).permissions, before);
  await say(C, 1, '/lock 1h'); advance(3700); const sweep = (await import('../tgcloud/tasks/sweep.js')).default; await sweep({}, {}); assert.deepEqual(telegram.chats.get(C).permissions, before);
});
const captcha = async () => db.get("SELECT * FROM captcha_sessions ORDER BY id DESC LIMIT 1");
test('CAPTCHA: чужой не может пройти, верный ответ снимает ограничение', async () => {
  await enable(C, 'captcha', { kind: 'math' }); await join(C, 5); assert.equal(status(5).status, 'restricted'); const s = await captcha(); const chat = { id: C, type: 'supergroup' }; const p = (u, o) => press(u, `cp:${s.id}:${o}`, chat, { messageId: s.message_id });
  await p(6, s.answer); assert.equal(status(5).status, 'restricted'); await p(5, (s.answer + 1) % 4); assert.equal((await captcha()).attempts, 1); await p(5, s.answer); assert.equal(status(5).status, 'member'); assert.equal((await captcha()).status, 'passed'); assert.deepEqual(await errors(), []);
});
test('CAPTCHA: тайм-аут исключает; без очереди задач срабатывает sweep', async () => {
  await enable(C, 'captcha', { timeout: 30 }); await join(C, 5); advance(32); await runTasks(); assert.equal(status(5).status, 'left');
  taskState.fail = true; await join(C, 6); advance(40); taskState.fail = false; await (await import('../tgcloud/tasks/sweep.js')).default({}, {}); assert.equal(status(6).status, 'left');
});
test('CAPTCHA: если сообщение не отправилось, участник не остаётся ограниченным', async () => { await enable(C, 'captcha'); telegram.fail.sendMessage = [{ code: 403, description: 'no' }]; await join(C, 5); assert.equal(status(5).status, 'member'); });
test('рейд: порог включает режим и ограничивает новых', async () => { await enable(C, 'antiraid', { joins: 3 }); for (const u of [21, 22, 23, 24]) await join(C, u); assert.equal(status(21).status, 'member'); assert.equal(status(23).status, 'restricted'); assert.equal(status(24).status, 'restricted'); assert.equal(await n("SELECT count(*) AS n FROM audit_logs WHERE op = 'raid_on'"), 1); });
test('заявки: автоматический приём и CAPTCHA в личном чате', async () => {
  await enable(C, 'joinreq', { mode: 'auto' }); const req = (id) => dispatch('chat_join_request', { chat: { id: C, type: 'supergroup', title: 'Test' }, from: user(id), user_chat_id: id, date: ts() }); await req(5); assert.equal(telegram.of('approveChatJoinRequest').length, 1);
  await enable(C, 'joinreq', { mode: 'captcha' }); await req(6); const s = await captcha(); assert.equal(s.message_chat_id, 6); await press(6, `cp:${s.id}:${s.answer}`, { id: 6, type: 'private' }, { messageId: s.message_id }); assert.equal(telegram.of('approveChatJoinRequest').length, 2);
});
test('приветствие: одно на вступление, безопасное имя, автоудаление', async () => {
  await enable(C, 'welcome', { text: '<b>Привет</b>, {mention}!', delete_after: 60 }); telegram.calls = []; await join(C, 5); await say(C, 5, null, { new_chat_members: [user(5)] }); const sent = telegram.of('sendMessage'); assert.equal(sent.length, 1); assert.ok(sent[0].text.includes('tg://user?id=5')); advance(62); await runTasks(); assert.ok(telegram.of('deleteMessage').length >= 2);
});
test('неверная разметка шаблона не ломает отправку', async () => { await enable(C, 'welcome', { text: '<b>Привет, {first_name}' }); await join(C, 5); const s = telegram.of('sendMessage'); assert.equal(s.at(-1).parse_mode, undefined); assert.equal(s.at(-1).text, 'Привет, U5'); });
test('фильтр контента и ограничения новичков', async () => {
  await enable(C, 'content', { allow_sticker: false, newbie_hours: 24, newbie_block: ['link'] }); assert.equal(exists(C, await say(C, 5, null, { sticker: { file_id: 's', file_unique_id: 's' } })), false);
  await join(C, 6); assert.equal(exists(C, await say(C, 6, 'https://a.uz')), false); assert.equal(exists(C, await say(C, 6, 'текст')), true); assert.equal(exists(C, await say(C, 5, 'https://a.uz')), true);
});
test('автоответы: триггеры, задержка, без ответа ботам', async () => {
  const { saveResponse } = await import('../tgcloud/lib/publishing/responses.js'); await enable(C, 'responses', { min_interval: 0 }); await saveResponse(C, { trigger: 'contains', pattern: 'цена', text: 'Прайс', cooldown: 60 }); await saveResponse(C, { trigger: 'command', pattern: '/faq', text: 'FAQ', cooldown: 0 });
  telegram.calls = []; await say(C, 5, 'Какая ЦЕНА?'); await say(C, 5, 'цена'); assert.equal(telegram.of('sendMessage').length, 1); await say(C, 5, '/faq'); assert.equal(telegram.of('sendMessage').length, 2); advance(61); await say(C, 5, 'цена', { from: user(9, { is_bot: true }) }); assert.equal(telegram.of('sendMessage').length, 2);
});
test('жалобы: категория, карточка, действие один раз, лимит', async () => {
  const m = await say(C, 5, 'плохое'); await say(C, 6, '/report', { reply_to_message: m }); const r = await db.get('SELECT * FROM reports'); const chat = { id: C, type: 'supergroup' };
  await press(7, `rc:${r.id}:spam`, chat); assert.equal((await db.get('SELECT status FROM reports')).status, 'draft'); await press(6, `rc:${r.id}:spam`, chat); assert.equal((await db.get('SELECT status FROM reports')).status, 'open');
  await press(6, `ra:${r.id}:ban`, chat); assert.equal(status(5).status, 'member'); await press(1, `ra:${r.id}:warn`, chat); await press(1, `ra:${r.id}:ban`, chat); assert.equal(await warnCount(C, 5), 1); assert.equal(status(5).status, 'member'); assert.equal((await db.get('SELECT status FROM reports')).status, 'resolved');
});
test('бот без прав: сообщения не удаляются, ошибок нет', async () => { await connect(-1002, { bot: { can_delete_messages: false, can_restrict_members: false } }); await enable(-1002, 'antiads'); await enable(-1002, 'cleaner'); assert.equal(exists(-1002, await say(-1002, 5, 'казино 1xbet')), true); assert.equal(exists(-1002, await say(-1002, 5, null, { new_chat_title: 'x' })), true); assert.deepEqual(await errors(), []); });
test('429: удаление повторяется через задачу', async () => { await enable(C, 'antiads'); telegram.fail.deleteMessage = [{ code: 429, description: 'Too Many Requests', parameters: { retry_after: 5 } }]; const m = await say(C, 5, 'казино 1xbet'); assert.equal(exists(C, m), true); assert.ok(queue.some((q) => q.name === 'apiRetry')); advance(7); await runTasks(); assert.equal(exists(C, m), false); });
test('сетевой сбой фиксируется в журнале ошибок', async () => { await enable(C, 'antiads'); telegram.fail.deleteMessage = [{ network: true }]; await say(C, 5, 'казино 1xbet'); assert.equal((await errors()).length, 1); assert.equal(exists(C, await say(C, 6, 'казино 1xbet')), false); });
test('чужой канал: удаление и блокировка канала, а не «пользователя»', async () => { await enable(C, 'antiads', { w_sender_chat: 90 }); await say(C, 136817688, 'текст', { sender_chat: { id: -100777, title: 'Ads' } }); assert.equal(telegram.of('banChatSenderChat').length, 1); assert.equal(await n('SELECT count(*) AS n FROM warnings'), 0); });
test('связанный канал не проверяется', async () => { await enable(C, 'antiads'); assert.equal(exists(C, await say(C, 777000, 'казино 1xbet', { is_automatic_forward: true, sender_chat: { id: -100500 } })), true); });
test('обычная группа: ограничение недоступно, причина понятна', async () => { await connect(-5, { type: 'group' }); telegram.calls = []; await say(-5, 1, '/mute 55555 10m'); assert.match(telegram.of('sendMessage')[0].text, /superguruh/); assert.equal(telegram.of('restrictChatMember').length, 0); assert.equal((await getCommunity(-5)).type, 'group'); assert.ok(BOT_ID); });
