// Маршрутизация нажатий. Каждое действие заново проверяет права: данным кнопки не доверяем.
import { answer, edit, tryApi, send } from '../core/telegram.js';
import { getUser, touchUser, setUser, setDialog, pressOnce, LANGS } from '../core/users.js';
import { authorize, setRole, communitiesOf } from '../core/access.js';
import { getCommunity, setModule, setCommunity, applyProfile, resetAll, removeEntry, mod } from '../core/community.js';
import { moduleById, LIST_KINDS } from '../core/registry.js';
import { AppError, logError } from '../core/errors.js';
import { audit } from '../core/audit.js';
import { refresh, leaveAndPurge } from '../core/lifecycle.js';
import { isSuperAdmin } from '../core/platform.js';
import { one, run, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';
import { cut, stripTags } from '../utilities/text.js';
import { t, plain } from '../localization/index.js';
import { onCaptchaPress } from '../moderation/captcha.js';
import { welcome, sendWelcome } from '../moderation/join.js';
import { submitReport, handleReport, reportCard } from '../moderation/reports.js';
import { deleteNow } from '../moderation/sanctions.js';
import { period } from '../analytics/stats.js';
import { exportCsv } from '../analytics/report.js';
import * as posts from '../publishing/posts.js';
import { pressResponse, listResponses, saveResponse, deleteResponse, TRIGGERS } from '../publishing/responses.js';
import { resendFile, deleteFile, deleteBookmark, saveFile, saveBookmark } from '../media/tools.js';
import * as S from './screens.js';
import { fileOf } from '../moderation/content.js';

const num = (x) => { const n = Number(x); if (!Number.isSafeInteger(n)) throw new AppError('bad_input'); return n; };
const field = (id, i) => { const f = moduleById(id)?.fields[num(i)]; if (!f) throw new AppError('bad_input'); return f; };
const settingsOf = async (chat, x) => (await authorize(num(chat), x.user.id, 'settings')).c;
const saved = async (c, x, id, reason) => { await audit(c.id, { op: 'settings', actor: x.user.id, target: id, reason }); return getCommunity(c.id); };
const pageOf = (i) => Math.floor(Number(i) / 9);

// Нажатия в личном чате: обработчик возвращает экран, { toast } или null.
const PRIVATE = {
  async l(x, lang) { if (!LANGS.includes(lang)) throw new AppError('bad_input'); x.user = await setUser(x.user.id, { lang }); x.L = lang; return S.home(x.user); },
  async m(x, name) {
    await setDialog(x.user.id, null);
    switch (name) {
      case 'my': return S.my(x.user);
      case 'stats': return S.my(x.user, 'st');
      case 'addg': return S.addScreen(x.L, 'group');
      case 'addc': return S.addScreen(x.L, 'channel');
      case 'tools': return S.tools(x.L);
      case 'set': return S.settings(x.user);
      case 'help': return S.simple(x.L, 'help.private');
      case 'about': return S.simple(x.L, 'about');
      case 'super': if (!(await isSuperAdmin(x.user.id))) throw new AppError('no_access'); return S.superScreen(x.L);
      default: return S.home(x.user);
    }
  },
  async nt(x, v) { x.user = await setUser(x.user.id, { notifyOptIn: v === '1' }); return S.settings(x.user); },
  async c(x, chat) { await setDialog(x.user.id, null); return S.community(await authorize(num(chat), x.user.id, 'view', { allowInactive: true }), x.L); },
  async rf(x, chat) { await authorize(num(chat), x.user.id, 'view', { allowInactive: true }); await refresh(num(chat)); return S.community(await authorize(num(chat), x.user.id, 'view', { fresh: true, allowInactive: true }), x.L); },
  async cm(x, chat, id, page = '0') { const c = await settingsOf(chat, x); return id ? (moduleById(id) ? S.moduleScreen(c, id, x.L, num(page)) : S.modules(c, x.L)) : S.modules(c, x.L); },
  async mt(x, chat, id, v) {
    let c = await settingsOf(chat, x); await setModule(c.id, id, { enabled: v === '1' });
    await audit(c.id, { op: v === '1' ? 'module_on' : 'module_off', actor: x.user.id, target: id }); c = await getCommunity(c.id);
    return S.moduleScreen(c, id, x.L);
  },
  async fb(x, chat, id, i, v) { const f = field(id, i); let c = await settingsOf(chat, x); await setModule(c.id, id, { patch: { [f.key]: v === '1' } }); c = await saved(c, x, id, `${f.key}=${v}`); return S.moduleScreen(c, id, x.L, pageOf(i)); },
  async fs(x, chat, id, i, o) { const f = field(id, i); let c = await settingsOf(chat, x); await setModule(c.id, id, { patch: { [f.key]: f.options?.[num(o)] } }); c = await saved(c, x, id, `${f.key}=${f.options[num(o)]}`); return S.moduleScreen(c, id, x.L, pageOf(i)); },
  async fm(x, chat, id, i, o, v) {
    const f = field(id, i); let c = await settingsOf(chat, x); if (f.type !== 'multi') throw new AppError('bad_input');
    if (o !== undefined) { const opt = f.options[num(o)]; const cur = new Set(mod(c, id).cfg[f.key]); if (v === '1') cur.add(opt); else cur.delete(opt); await setModule(c.id, id, { patch: { [f.key]: [...cur] } }); c = await saved(c, x, id, f.key); }
    return S.multiScreen(c, id, num(i), x.L);
  },
  async fe(x, chat, id, i) {
    const f = field(id, i); const c = await settingsOf(chat, x);
    await setDialog(x.user.id, { k: 'field', chat: c.id, mod: id, i: num(i) });
    const hint = f.type === 'int' ? t(x.L, 'ask.int', { min: f.min, max: f.max, unit: f.unit ? plain(x.L, `u.${f.unit}`) : '' }) : t(x.L, `ask.${f.type}`);
    return { text: `<b>${S.fieldLabel(id, f, x.L)}</b>\n${hint}${id === 'welcome' && f.type === 'text' ? `\n\n${t(x.L, 'ask.vars')}` : ''}`, kb: [[S.btn(plain(x.L, 'b.cancel'), `cm:${c.id}:${id}:${pageOf(i)}`)]] };
  },
  async wp(x, chat) { const c = await settingsOf(chat, x); const r = await sendWelcome(c, { id: x.user.id, first_name: x.user.firstName, username: x.user.username }, { to: x.user.id }); if (!r.ok) throw new AppError('tg_error', { text: r.error }); return { toast: plain(x.L, 'done') }; },
  async pr(x, chat, name) { let c = await settingsOf(chat, x); if (name) { await applyProfile(c.id, name); await audit(c.id, { op: 'profile', actor: x.user.id, target: name }); c = await getCommunity(c.id); } return S.profiles(c, x.L); },
  async ls(x, chat, kind) { const { c } = await authorize(num(chat), x.user.id, 'lists'); return LIST_KINDS.includes(kind) ? S.listScreen(c, kind, x.L) : S.listMenu(c, x.L); },
  async la(x, chat, kind) { const { c } = await authorize(num(chat), x.user.id, 'lists'); if (!LIST_KINDS.includes(kind)) throw new AppError('bad_input'); await setDialog(x.user.id, { k: 'list', chat: c.id, kind }); return { text: `<b>${t(x.L, `lk.${kind}`)}</b>\n${t(x.L, `lh.${kind}`)}\n\n${t(x.L, 'ask.list')}`, kb: [[S.btn(plain(x.L, 'b.cancel'), `ls:${c.id}:${kind}`)]] }; },
  async lr(x, chat, id) { const { c } = await authorize(num(chat), x.user.id, 'lists'); const r = await one(sql`SELECT kind, value FROM list_entries WHERE id = ${num(id)} AND chat_id = ${c.id}`); if (!r) throw new AppError('not_found'); await removeEntry(c.id, r.kind, r.value); await audit(c.id, { op: 'list', actor: x.user.id, target: r.value, reason: `-${r.kind}` }); return S.listScreen(c, r.kind, x.L); },
  async st(x, chat, name = '7d') { const { c } = await authorize(num(chat), x.user.id, 'stats', { allowInactive: true }); return S.statsScreen(c, name, x.L); },
  async sx(x, chat, name) { const { c } = await authorize(num(chat), x.user.id, 'stats', { allowInactive: true }); const r = await exportCsv(c, period(name, c.tz), x.user.id, x.L); if (!r.ok) throw new AppError('tg_error', { text: r.error }); return { toast: plain(x.L, 'done') }; },
  async rp(x, chat) { return S.reportsScreen((await authorize(num(chat), x.user.id, 'reports')).c, x.L); },
  async rv(x, id) { const r = await one(sql`SELECT * FROM reports WHERE id = ${num(id)}`); if (!r) throw new AppError('not_found'); const { c } = await authorize(r.chat_id, x.user.id, 'reports'); const card = reportCard(c, r, x.L); return { text: card.text, kb: [...card.reply_markup.inline_keyboard, [S.btn(plain(x.L, 'b.back'), `rp:${c.id}`)]] }; },
  async au(x, chat) { return S.auditScreen((await authorize(num(chat), x.user.id, 'audit', { allowInactive: true })).c, x.L); },
  async ro(x, chat, uid, r) { const { c } = await authorize(num(chat), x.user.id, 'roles', { fresh: !!uid }); if (uid) { const role = r === 'm' ? 'moderator' : 'admin'; await setRole(c.id, num(uid), role); await audit(c.id, { op: 'role', actor: x.user.id, target: uid, reason: role }); } return S.rolesScreen(c, x.L); },
  async lg(x, chat, target) { let { c } = await authorize(num(chat), x.user.id, 'roles'); if (target !== undefined) { await setLogChat(c, x.user.id, num(target)); c = await getCommunity(c.id); } return S.logScreen(c, x.user); },
  async cl(x, chat, kind, lang) { let c = await settingsOf(chat, x); if (kind) { await setCommunity(c.id, kind === 'n' ? { notifyLang: lang } : { lang }); c = await saved(c, x, 'lang', `${kind}=${lang}`); } return S.langCommunity(c, x.L); },
  async dg(x, chat) { return S.dangerScreen((await authorize(num(chat), x.user.id, 'danger', { allowInactive: true })).c, x.L); },
  async dq(x, chat, what) { if (!['reset', 'erase'].includes(what)) throw new AppError('bad_input'); return S.confirmScreen((await authorize(num(chat), x.user.id, 'danger', { allowInactive: true })).c, what, x.L); },
  async dy(x, chat, what) {
    const { c } = await authorize(num(chat), x.user.id, 'danger', { fresh: true, allowInactive: true });
    if (what === 'erase') { await leaveAndPurge(c.id); return S.my(x.user); }
    if (what !== 'reset') throw new AppError('bad_input');
    await resetAll(c.id); await audit(c.id, { op: 'reset', actor: x.user.id }); return S.community(await authorize(c.id, x.user.id, 'view', { allowInactive: true }), x.L);
  },
  // Автоответы
  async rs(x, chat) { return S.responsesScreen(await settingsOf(chat, x), x.L); },
  async ry(x, chat, trig) { const c = await settingsOf(chat, x); if (!TRIGGERS.includes(trig)) return { text: t(x.L, 'resp.type'), kb: [...TRIGGERS.map((k) => [S.btn(plain(x.L, `tr.${k}`), `ry:${c.id}:${k}`)]), [S.btn(plain(x.L, 'b.back'), `rs:${c.id}`)]] }; await setDialog(x.user.id, { k: 'resp', chat: c.id, trigger: trig }); return { text: t(x.L, 'resp.pattern'), kb: [[S.btn(plain(x.L, 'b.cancel'), `rs:${c.id}`)]] }; },
  async re(x, chat, id, v) { const c = await settingsOf(chat, x); const r = (await listResponses(c.id)).find((q) => q.id === num(id)); if (!r) throw new AppError('not_found'); await saveResponse(c.id, { ...r, enabled: v === '1' }); return S.responsesScreen(c, x.L); },
  async rd(x, chat, id) { const c = await settingsOf(chat, x); await deleteResponse(c.id, num(id)); await audit(c.id, { op: 'settings', actor: x.user.id, target: 'responses', reason: `-${id}` }); return S.responsesScreen(c, x.L); },
  async ca(x, chat) { return S.calendarScreen((await authorize(num(chat), x.user.id, 'posts')).c, x.L); },
  // Публикации
  pl: (x) => S.postsScreen(x.user),
  async pn(x) { const first = (await communitiesOf(x.user.id)).find((r) => r.status === 'active'); const c = first && (await getCommunity(first.chat_id)); const id = await posts.createPost(x.user.id, c?.tz); await setDialog(x.user.id, { k: 'post', id, step: 'text' }); return { text: t(x.L, 'post.ask_text'), kb: [[S.btn(plain(x.L, 'b.done'), `p:${id}`)]] }; },
  async p(x, id) { await setDialog(x.user.id, null); return S.postScreen(num(id), x.user); },
  async pe(x, id, step) { const p = await posts.getPost(num(id), x.user.id); if (!['text', 'buttons', 'time'].includes(step)) throw new AppError('bad_input'); await setDialog(x.user.id, { k: 'post', id: p.id, step }); return { text: t(x.L, `post.ask_${step}`, { tz: p.tz }), kb: [[S.btn(plain(x.L, 'b.done'), `p:${p.id}`)]] }; },
  async pf(x, id, k, v) { if (!['pin', 'silent', 'sign'].includes(k)) throw new AppError('bad_input'); await posts.updatePost(num(id), x.user.id, { [k]: v === '1' }); return S.postScreen(num(id), x.user); },
  async pr2(x, id, v) { await posts.updatePost(num(id), x.user.id, { repeat: v }); return S.postScreen(num(id), x.user); },
  async pa(x, id, v) { await posts.updatePost(num(id), x.user.id, { deleteAfter: num(v) }); return S.postScreen(num(id), x.user); },
  async pm(x, id) { await posts.clearMedia(num(id), x.user.id); return S.postScreen(num(id), x.user); },
  async pt(x, id, chat, v) { if (chat) { const p = await posts.getPost(num(id), x.user.id); const cur = new Set(p.targets.map((q) => q.chat_id)); if (v === '1') cur.add(num(chat)); else cur.delete(num(chat)); await posts.setTargets(p.id, x.user.id, [...cur]); } return S.postTargets(num(id), x.user); },
  async pv(x, id) { const p = await posts.getPost(num(id), x.user.id); posts.validatePost(p); const r = await posts.deliver(x.user.id, p); if (!r.ok) throw new AppError('tg_error', { text: r.error }); return { toast: plain(x.L, 'done') }; },
  async pq(x, id) { await posts.publishNow(num(id), x.user.id); return { ...(await S.postScreen(num(id), x.user)), toast: plain(x.L, 'post.queued') }; },
  async pc(x, id) { await posts.cancelPost(num(id), x.user.id); return S.postsScreen(x.user); },
  async pd(x, id) { await posts.removePost(num(id), x.user.id); return S.postsScreen(x.user); },
  // Медиа и закладки
  mf: (x) => S.filesScreen(x.user), mb: (x) => S.bookmarksScreen(x.user),
  async mr(x, id) { await resendFile(x.user.id, num(id)); return { toast: plain(x.L, 'done') }; },
  async mx(x, id) { await deleteFile(x.user.id, num(id)); return S.filesScreen(x.user); },
  async bx(x, id) { await deleteBookmark(x.user.id, num(id)); return S.bookmarksScreen(x.user); },
  async ms(x) { const f = x.q.message?.reply_to_message && fileOf(x.q.message.reply_to_message); if (!f) throw new AppError('not_found'); await saveFile(x.user.id, f); return { toast: plain(x.L, 'saved') }; },
  async bs(x) { const src = x.q.message?.reply_to_message; const url = (src?.text ?? '').match(/https?:\/\/\S+/)?.[0]; if (!url) throw new AppError('not_found'); await saveBookmark(x.user.id, url); return { toast: plain(x.L, 'saved') }; },
};

/** Чат журнала: пользователь обязан быть администратором и в нём. */
export async function setLogChat(c, userId, target) {
  if (target) {
    if (target === c.id) throw new AppError('bad_value');
    await authorize(target, userId, 'settings', { fresh: true });
    const r = await send(target, t(c.notifyLang, 'log.connected', { chat: c.title }), { disable_notification: true });
    if (!r.ok) throw new AppError('tg_error', { text: r.error });
  }
  await setCommunity(c.id, { logChatId: target || null });
  await audit(c.id, { op: 'settings', actor: userId, target: 'log_chat', reason: String(target || '-') });
}

// Нажатия, доступные в группах и по ссылкам из уведомлений.
const SHARED = {
  cp: (q, id, i) => onCaptchaPress(q, num(id), num(i), welcome),
  async rc(q, id, cat) { const c = await submitReport(num(id), q.from.id, cat); await answer(q.id, plain(c.lang, 'rep.sent'), true); if (q.message) await deleteNow(q.message.chat.id, [q.message.message_id]); },
  async ra(q, id, action) {
    const { c, report } = await handleReport(num(id), q.from.id, action);
    const u = await getUser(q.from.id); const L = q.message?.chat.type === 'private' ? u?.lang ?? c.notifyLang : c.notifyLang;
    await answer(q.id, plain(L, 'done')); const card = reportCard(c, report, L);
    if (q.message) await edit(q.message.chat.id, q.message.message_id, card.text, card.reply_markup);
  },
  async ru(q, chat) {
    const c = await getCommunity(num(chat));
    if (!c || q.message?.chat.id !== c.id) return answer(q.id);
    const { on, cfg } = mod(c, 'rules');
    return answer(q.id, on ? cut(stripTags(cfg.text || t(c.lang, 'def.rules')), 200) : plain(c.lang, 'e.module_off'), true);
  },
  async rk(q, chat) { const c = await getCommunity(num(chat)); if (!c || q.message?.chat.id !== c.id) return answer(q.id); await run(sql`INSERT INTO known_members (chat_id, user_id, first_name, status, rules_ack_at) VALUES (${c.id}, ${q.from.id}, ${q.from.first_name.slice(0, 64)}, 'member', ${now()}) ON CONFLICT(chat_id, user_id) DO UPDATE SET rules_ack_at = excluded.rules_ack_at`); return answer(q.id, plain(c.lang, 'rules.ack'), true); },
  async jr(q, chat, uid, v) {
    const { c } = await authorize(num(chat), q.from.id, 'moderate', { right: 'can_invite_users', fresh: true });
    const ok = v === '1'; const r = await tryApi(ok ? 'approveChatJoinRequest' : 'declineChatJoinRequest', { chat_id: c.id, user_id: num(uid) });
    if (!r.ok && !r.queued) throw new AppError('tg_error', { text: r.error });
    await audit(c.id, { op: ok ? 'join_approved' : 'join_declined', actor: q.from.id, target: uid });
    await answer(q.id, plain(c.notifyLang, 'done')); if (q.message) await tryApi('editMessageReplyMarkup', { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  },
  async ar(q, pattern) { await answer(q.id); const c = q.message && (await getCommunity(q.message.chat.id)); if (c) await pressResponse(c, pattern, q.from); },
};

export async function onCallback(q) {
  const [name, ...args] = String(q.data ?? '').split(':');
  if (!(await pressOnce(q.from.id, q.message?.message_id, q.data ?? ''))) return answer(q.id);
  const isPrivate = q.message?.chat.type === 'private';
  let user = await getUser(q.from.id); const L = user?.lang ?? 'uz';
  try {
    if (Object.hasOwn(SHARED, name)) return await SHARED[name](q, ...args);
    if (!isPrivate || !Object.hasOwn(PRIVATE, name)) return await answer(q.id);
    user = await touchUser(q.from, { started: true });
    const x = { q, user: { ...user, lang: user.lang ?? 'uz' }, L };
    const out = await PRIVATE[name](x, ...args);
    await answer(q.id, out?.toast);
    if (out?.text) await edit(q.message.chat.id, q.message.message_id, out.text, { inline_keyboard: out.kb });
  } catch (e) {
    if (e instanceof AppError) return answer(q.id, plain(L, `e.${e.code}`, e.params), true);
    await logError(`callback:${name}`, e, q.message?.chat.id);
    return answer(q.id, plain(L, 'e.internal'), true);
  }
  return null;
}
