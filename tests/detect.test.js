import test from 'node:test';
import assert from 'node:assert/strict';
import { skeleton, matchPhrase, mixedWords, countInvisible, noisy } from '../tgcloud/lib/moderation/normalize.js';
import { analyze, serviceType, parseUrl, telegramLink } from '../tgcloud/lib/moderation/content.js';
import { adSignals, spamSignals, riskOf, decide } from '../tgcloud/lib/moderation/detect.js';
import { defaultsOf, LIST_KINDS } from '../tgcloud/lib/core/registry.js';
import { floodStep } from '../tgcloud/lib/moderation/pipeline.js';
import { detectPlatform } from '../tgcloud/lib/media/tools.js';
import { toHtml } from '../tgcloud/lib/utilities/entities.js';
import { parseButtons, csv, utf8 } from '../tgcloud/lib/utilities/text.js';
import { parseDuration, parseDateTime, nextRun, toUnix, fmt, shiftDay } from '../tgcloud/lib/utilities/time.js';
import { renderTemplate } from '../tgcloud/lib/publishing/templates.js';
import { parseCommand } from '../tgcloud/lib/moderation/commands.js';

const hit = (text, word) => matchPhrase(skeleton(text), word);
const env = (over = {}) => ({ lists: Object.fromEntries(LIST_KINDS.map((k) => [k, new Set(over[k] ?? [])])), counters: { dup: 0, mass: 0, media: 0 }, ownNames: new Set(['mychat']), ownIds: new Set([-1001]), newcomer: false });
const msg = (text, extra = {}) => ({ chat: { id: -1001 }, from: { id: 5 }, text, ...extra });
const ads = (text, extra, e = env(), cfg = {}) => { const m = msg(text, extra); return adSignals(analyze(m), m, { ...defaultsOf('antiads'), ...cfg }, e).map((s) => s.rule); };
const spam = (text, extra, e = env()) => { const m = msg(text, extra); return spamSignals(analyze(m), defaultsOf('antispam'), e).map((s) => s.rule); };

test('нормализация: подмена букв, невидимые символы, разрядка, узбекский апостроф', () => {
  assert.ok(hit('Лучшее КАЗИНО', 'казино')); assert.ok(hit('к\u200bа\u200bз\u200bи\u200bно', 'казино')); assert.ok(hit('кaзинo', 'казино')); assert.ok(hit('к а з и н о тут', 'казино')); assert.ok(hit('каааазино', 'казино'));
  assert.ok(hit("obuna bo'ling", 'obuna boling')); assert.ok(hit('obuna bo‘ling', 'obuna boling')); assert.ok(hit('рекламный пост', 'реклам*'));
  assert.ok(!hit('магазинов', 'казино')); assert.ok(!hit('стол', 'тол'));
});
test('подмена алфавитов не срабатывает на обычных словах', () => {
  assert.equal(mixedWords('Пpивет'), 1); assert.equal(mixedWords('Привет, hello, IT-компания, Telegram-бот'), 0); assert.equal(mixedWords('Assalomu alaykum'), 0);
});
test('невидимые символы: семейные эмодзи не считаются', () => { assert.equal(countInvisible('👨\u200d👩\u200d👧 ❤️'), 0); assert.equal(countInvisible('a\u200bb\u200bc\u2060'), 3); assert.ok(!noisy('Обычный текст сообщения!!!')); assert.ok(noisy('====================')); });
test('ссылки: разбор, скрытые, Telegram', () => {
  assert.equal(parseUrl('https://User@WWW.Example.com:80/x').host, 'example.com');
  assert.equal(telegramLink(parseUrl('t.me/+abc')).kind, 'invite'); assert.equal(telegramLink(parseUrl('https://t.me/some_bot?start=1')).kind, 'bot'); assert.equal(telegramLink(parseUrl('https://t.me/durov/12')).messageId, 12); assert.equal(telegramLink(parseUrl('https://t.me/c/123/4/56')).messageId, 56); assert.equal(telegramLink(parseUrl('tg://resolve?domain=durov')).name, 'durov');
  const a = analyze(msg('gov.uz', { entities: [{ type: 'text_link', offset: 0, length: 6, url: 'https://evil.com' }] })); assert.ok(a.links[0].hidden);
  assert.ok(!analyze(msg('наш сайт', { entities: [{ type: 'text_link', offset: 0, length: 8, url: 'https://evil.com' }] })).links[0].hidden);
  assert.equal(analyze(msg('Конец предложения.Новое начало и версия 1.2.3')).links.length, 0);
});
test('реклама: каналы, боты, рефералы, азартные игры, финансы, контакты', () => {
  assert.deepEqual(ads('Подробнее t.me/other_channel'), ['tme']); assert.deepEqual(ads('t.me/mychat/5'), []); assert.ok(ads('Жми @super_bot', { entities: [{ type: 'mention', offset: 4, length: 10 }] }).includes('bot'));
  assert.ok(ads('https://shop.com/?ref=777').includes('referral')); assert.ok(ads('1xbet промокод').includes('gambling')); assert.ok(ads('Пассивный доход каждый день').includes('finance'));
  assert.ok(ads('+998 90 123 45 67, +998 91 765 43 21').includes('contacts'));
  assert.ok(ads('x', { forward_origin: { type: 'channel', chat: { id: -100999, username: 'ads' } } }).includes('fwd_channel'));
  assert.ok(ads('x', { sender_chat: { id: -100999 } }).includes('sender_chat'));
});
test('обычная ссылка не считается рекламой, пока правило не включено', () => {
  assert.deepEqual(ads('Документация: https://example.uz/docs'), []); assert.deepEqual(ads('https://example.uz/docs', {}, env(), { block_links: true }), ['link']);
  assert.deepEqual(ads('https://docs.example.uz', {}, env({ allow_domain: ['example.uz'] }), { block_links: true }), []);
  assert.deepEqual(ads('Добрый день! Встреча завтра в 10:00, повестка во вложении.'), []);
});
test('спам: признаки, пороги, ограничение 0–100', () => {
  assert.ok(spam('evil.com', {}, env({ block_domain: ['evil.com'] })).includes('blocked_domain')); assert.ok(spam('bit.ly/abc').includes('shortener')); assert.ok(spam('слово ругань тут', {}, env({ keyword: ['ругань'] })).includes('keyword'));
  assert.equal(riskOf([{ w: 80 }, { w: 90 }]), 100);
  const cfg = defaultsOf('moderation'); assert.deepEqual([0, 29, 30, 59, 60, 79, 80, 100].map((r) => decide(r, cfg)), ['allow', 'allow', 'log', 'log', 'delete', 'delete', 'restrict', 'restrict']);
});
test('лестница флуда; постоянная блокировка по умолчанию выключена', () => {
  const cfg = defaultsOf('antiflood'); assert.deepEqual([1, 2, 3, 4, 5, 9].map((n) => floodStep(n, cfg)), ['warn', 'delete', 'mute_1', 'mute_2', 'mute_2', 'mute_2']); assert.equal(floodStep(5, { ...cfg, ban_enabled: true }), 'ban');
});
test('служебные сообщения', () => { assert.equal(serviceType({ from: { id: 1 }, new_chat_members: [{ id: 1 }] }), 'join'); assert.equal(serviceType({ from: { id: 1 }, new_chat_members: [{ id: 2 }] }), 'added'); assert.equal(serviceType({ from: { id: 1 }, left_chat_member: { id: 2 } }), 'kicked'); assert.equal(serviceType({ text: 'x' }), null); });
test('внешние площадки: определяется только структура', () => {
  for (const [u, p] of [['https://www.tiktok.com/@a/video/123', 'tiktok'], ['https://youtu.be/dQw4w9WgXcQ', 'youtube'], ['https://youtube.com/shorts/dQw4w9WgXcQ', 'youtube_shorts'], ['https://www.instagram.com/reel/abc/', 'instagram_reels'], ['https://www.instagram.com/p/abc/', 'instagram'], ['https://fb.watch/abc/', 'facebook']]) assert.deepEqual([detectPlatform(u).platform, detectPlatform(u).valid], [p, true], u);
  assert.equal(detectPlatform('https://youtube.com/').valid, false); assert.equal(detectPlatform('https://notyoutube.com/shorts/dQw4w9WgXcQ'), null); assert.equal(detectPlatform('https://youtube.com.evil.com/x'), null);
});
test('форматирование: вложенность, пересечения, экранирование', () => {
  assert.equal(toHtml('a<b>c', [{ type: 'bold', offset: 0, length: 5 }]), '<b>a&lt;b&gt;c</b>');
  assert.equal(toHtml('abcd', [{ type: 'bold', offset: 0, length: 3 }, { type: 'italic', offset: 1, length: 3 }]), '<b>a<i>bc</i></b><i>d</i>');
  assert.equal(toHtml('abcd', [{ type: 'bold', offset: 0, length: 2 }, { type: 'italic', offset: 2, length: 2 }]), '<b>ab</b><i>cd</i>');
});
test('шаблон: экранирование имени и отсутствующие значения', () => {
  const out = renderTemplate('{mention} {username} [{last_name}] {member_count} {nope}', { user: { id: 7, first_name: '<b>Али' }, chatTitle: 'A&B', tz: 'Asia/Tashkent' });
  assert.equal(out, '<a href="tg://user?id=7">&lt;b&gt;Али</a> &lt;b&gt;Али [] — {nope}');
});
test('кнопки и CSV', () => {
  assert.equal(parseButtons('Сайт | https://a.uz && Код | #faq\nТг | tg://x').rows.length, 2); assert.equal(parseButtons('Плохо | javascript:alert(1)').errors.length, 1);
  assert.ok(csv([['=1+1', 'a;b']]).includes(`'=1+1;"a;b"`)); assert.deepEqual([...utf8('ў')], [...Buffer.from('ў')]);
});
test('время: длительность, ввод даты, повторы', () => {
  assert.deepEqual(['10m', '2h', '1d', '1w', '5', '30s', '400d', '2ч'].map(parseDuration), [600, 7200, 86400, 604800, null, null, null, 7200]);
  const tz = 'Asia/Tashkent'; const t = toUnix(2026, 12, 25, 18, 30, tz); assert.equal(t, Date.UTC(2026, 11, 25, 13, 30) / 1000);
  assert.equal(parseDateTime('25.12.2026 18:30', tz), t); assert.equal(parseDateTime('2026-12-25T18:30', tz), t); assert.equal(parseDateTime('31.02.2027 10:00', tz), null); assert.equal(parseDateTime('завтра', tz), null);
  assert.equal(nextRun(t, 'daily', tz, t + 3 * 86400 + 5), t + 4 * 86400); assert.equal(nextRun(t, 'none', tz), null);
  assert.equal(fmt(nextRun(toUnix(2027, 1, 31, 9, 0, tz), 'monthly', tz, toUnix(2027, 1, 31, 9, 0, tz)), tz), '28.02.2027 09:00'); assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
});
test('команда другого бота игнорируется', () => { assert.equal(parseCommand('/ban@other_bot', 'my_bot'), null); assert.deepEqual(parseCommand('/mute@My_Bot 10m спам', 'my_bot'), { name: 'mute', args: '10m спам' }); });
