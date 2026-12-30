// CAPTCHA для вступивших (scope join) и для заявок на вступление (scope request).
// Ответ хранится только в базе; кнопка содержит номер варианта, пройти может только адресат.
import { tasks } from 'sdk';
import { one, run, all, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';
import { esc } from '../utilities/text.js';
import { mod, getCommunity } from '../core/community.js';
import { send, tryApi, edit, answer } from '../core/telegram.js';
import { AppError, logError } from '../core/errors.js';
import { audit } from '../core/audit.js';
import { mute, unmute, kick, ban, deleteNow } from './sanctions.js';
import { t, plain } from '../localization/index.js';

const SYMBOLS = [['🍎', 'apple'], ['🚗', 'car'], ['🐱', 'cat'], ['🌳', 'tree'], ['⭐', 'star'], ['🏠', 'house'], ['🐟', 'fish'], ['☂️', 'umbrella'], ['🔑', 'key'], ['⚽', 'ball']];
const rnd = (n) => Math.floor(Math.random() * n);
const shuffle = (a) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = rnd(i + 1); [x[i], x[j]] = [x[j], x[i]]; } return x; };

export function challenge(kind, lang) {
  if (kind === 'math') {
    const a = 2 + rnd(9), b = 1 + rnd(9); const right = a + b; const set = new Set([right]);
    while (set.size < 4) set.add(Math.max(1, right + rnd(9) - 4));
    const options = shuffle([...set]);
    return { question: t(lang, 'cap.math', { a, b }), options: options.map(String), answer: options.indexOf(right) };
  }
  if (kind === 'symbol') {
    const options = shuffle(SYMBOLS).slice(0, 5); const i = rnd(5);
    return { question: t(lang, 'cap.symbol', { name: plain(lang, `sym.${options[i][1]}`) }), options: options.map((o) => o[0]), answer: i };
  }
  return { question: t(lang, 'cap.button'), options: [plain(lang, 'cap.confirm')], answer: 0 };
}

export async function startCaptcha(c, user, { scope = 'join', privateChatId = null } = {}) {
  const { cfg } = mod(c, 'captcha'); const lang = c.lang;
  // Заявка: писать пользователю можно 5 минут, поэтому срок не длиннее.
  const timeout = scope === 'request' ? Math.min(cfg.timeout, 280) : cfg.timeout;
  await run(sql`UPDATE captcha_sessions SET status = 'cancelled' WHERE chat_id = ${c.id} AND user_id = ${user.id} AND status = 'pending'`);
  let until = null;
  // Запас в час: даже при сбое задач участник не останется ограничен навсегда.
  if (scope === 'join') until = await mute(c, user.id, timeout + 3600, { source: 'captcha', reason: 'captcha', quiet: true });
  const q = challenge(scope === 'request' && cfg.kind === 'button' ? 'math' : cfg.kind, lang);
  const ins = await run(sql`INSERT INTO captcha_sessions (chat_id, user_id, scope, answer, restrict_until, status, expires_at, created_at)
    VALUES (${c.id}, ${user.id}, ${scope}, ${q.answer}, ${until}, 'pending', ${now() + timeout}, ${now()}) RETURNING id`);
  const id = ins.rows[0].id; const chatId = scope === 'request' ? privateChatId : c.id;
  const r = await send(chatId, `${t(lang, scope === 'request' ? 'cap.request' : 'cap.hello', { user: { html: `<a href="tg://user?id=${user.id}">${esc(user.first_name || user.id)}</a>` }, chat: c.title })}\n\n${q.question}\n\n<i>${t(lang, 'cap.time', { n: timeout })}</i>`, {
    reply_markup: { inline_keyboard: [q.options.map((o, i) => ({ text: o, callback_data: `cp:${id}:${i}` }))] },
  });
  if (!r.ok) { // проверку показать нельзя — не оставляем человека заблокированным
    await run(sql`UPDATE captcha_sessions SET status = 'cancelled' WHERE id = ${id}`);
    if (scope === 'join') await unmute(c, user.id, { source: 'captcha', expectedUntil: until });
    await audit(c.id, { op: 'error', target: String(user.id), reason: 'captcha', result: r.error });
    return false;
  }
  await run(sql`UPDATE captcha_sessions SET message_chat_id = ${chatId}, message_id = ${r.result.message_id} WHERE id = ${id}`);
  try { await tasks.enqueue('captchaExpire', { id }, { delay: timeout + 1 }); } catch (e) { await logError('enqueue:captchaExpire', e, c.id); } // резерв — sweep
  return true;
}

/** Атомарный переход из pending: результат обрабатывает только один вызов. */
const settle = async (id, status) => (await run(sql`UPDATE captcha_sessions SET status = ${status} WHERE id = ${id} AND status = 'pending' RETURNING *`)).rows[0] ?? null;

export async function onCaptchaPress(q, id, option, onPassed) {
  const s = await one(sql`SELECT * FROM captcha_sessions WHERE id = ${id}`);
  const lang = (s && (await getCommunity(s.chat_id))?.lang) || 'uz';
  if (!s || s.status !== 'pending') return answer(q.id, plain(lang, 'cap.gone'));
  if (s.user_id !== q.from.id || (q.message && q.message.chat.id !== s.message_chat_id)) return answer(q.id, plain(lang, 'cap.foreign'), true);
  const c = await getCommunity(s.chat_id); const { cfg } = mod(c, 'captcha');
  if (s.expires_at < now()) { await answer(q.id, plain(lang, 'cap.gone')); return failCaptcha(id); }
  if (option !== s.answer) {
    const r = await run(sql`UPDATE captcha_sessions SET attempts = attempts + 1 WHERE id = ${id} AND status = 'pending' RETURNING attempts`);
    const left = cfg.attempts - (r.rows[0]?.attempts ?? cfg.attempts);
    await answer(q.id, plain(lang, left > 0 ? 'cap.wrong' : 'cap.failed', { n: left }), true);
    return left > 0 ? null : failCaptcha(id);
  }
  if (!(await settle(id, 'passed'))) return answer(q.id);
  await answer(q.id, plain(lang, 'cap.ok'));
  if (s.scope === 'request') {
    const r = await tryApi('approveChatJoinRequest', { chat_id: c.id, user_id: s.user_id });
    await edit(s.message_chat_id, s.message_id, t(lang, r.ok || r.queued ? 'cap.approved' : 'cap.approve_failed', { chat: c.title }));
    return audit(c.id, { op: 'join_approved', target: String(s.user_id), reason: 'captcha', result: r.ok ? 'ok' : r.error });
  }
  await unmute(c, s.user_id, { source: 'captcha', expectedUntil: s.restrict_until });
  await deleteNow(s.message_chat_id, [s.message_id]);
  await audit(c.id, { op: 'captcha_passed', target: String(s.user_id) });
  return onPassed(c, q.from);
}

export async function failCaptcha(id) {
  const s = await settle(id, 'failed');
  if (!s) return;
  const c = await getCommunity(s.chat_id);
  if (!c || c.status !== 'active') return;
  const { cfg } = mod(c, 'captcha');
  if (s.scope === 'request') {
    await tryApi('declineChatJoinRequest', { chat_id: c.id, user_id: s.user_id });
    if (s.message_id) await edit(s.message_chat_id, s.message_id, t(c.lang, 'cap.declined', { chat: c.title }));
  } else {
    if (s.message_id) await deleteNow(s.message_chat_id, [s.message_id]);
    try {
      if (cfg.fail_action === 'kick') await kick(c, s.user_id, { reason: 'captcha' });
      else if (cfg.fail_action === 'ban') await ban(c, s.user_id, 0, { reason: 'captcha', source: 'auto' });
      else await mute(c, s.user_id, 0, { reason: 'captcha', source: 'captcha' }); // keep: писать нельзя до решения администратора
    } catch (e) { if (!(e instanceof AppError)) throw e; }
  }
  await audit(c.id, { op: 'captcha_failed', target: String(s.user_id) });
}
export async function expireCaptchas() {
  for (const s of await all(sql`SELECT id FROM captcha_sessions WHERE status = 'pending' AND expires_at < ${now() - 5} ORDER BY expires_at LIMIT 20`)) await failCaptcha(s.id);
}
