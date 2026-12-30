// Экраны личного чата: { text, kb }. Настройки модулей строятся из реестра.
import { t, plain, has, units, LANG_NAMES } from '../localization/index.js';
import { modulesFor, moduleById, LIST_KINDS, PROFILES } from '../core/registry.js';
import { mod, blocker, lists, moduleList } from '../core/community.js';
import { communitiesOf, adminsOf } from '../core/access.js';
import { platform, isSuperAdmin } from '../core/platform.js';
import { esc, cut, stripTags } from '../utilities/text.js';
import { fmt, humanDuration, now } from '../utilities/time.js';
import { all, one, sql } from '../utilities/sqlx.js';
import { overview, period } from '../analytics/stats.js';
import { statsText } from '../analytics/report.js';
import { listReports } from '../moderation/reports.js';
import { listPosts, getPost, calendar } from '../publishing/posts.js';
import { listResponses } from '../publishing/responses.js';
import { listFiles, listBookmarks } from '../media/tools.js';
import { tryApi } from '../core/telegram.js';

export const btn = (text, data) => ({ text, callback_data: data });
const grid = (items, n = 2) => items.reduce((rows, x, i) => { if (i % n === 0) rows.push([]); rows[rows.length - 1].push(x); return rows; }, []);
const back = (L, data) => [btn(plain(L, 'b.back'), data)];
const onoff = (v) => (v ? '✅' : '▫️');

export const langScreen = () => ({ text: "🌐 Tilni tanlang\nВыберите язык\nChoose your language", kb: Object.entries(LANG_NAMES).map(([k, v]) => [btn(v, `l:${k}`)]) });

export async function home(user) {
  const L = user.lang; const p = await platform();
  const kb = grid(['my', 'addg', 'addc', 'tools', 'stats', 'set', 'help', 'about'].map((k) => btn(plain(L, `menu.${k}`), `m:${k}`)));
  if (p.mini_app_url) kb.unshift([{ text: plain(L, 'b.panel'), web_app: { url: p.mini_app_url } }]);
  if (await isSuperAdmin(user.id)) kb.push([btn(plain(L, 'menu.super'), 'm:super')]);
  return { text: t(L, 'home', { name: user.firstName }), kb };
}
const GROUP_RIGHTS = 'change_info+delete_messages+restrict_members+invite_users+pin_messages+manage_topics';
const CHANNEL_RIGHTS = 'post_messages+edit_messages+delete_messages+invite_users+restrict_members';
export async function addScreen(L, kind) {
  const p = await platform(); const base = `https://t.me/${p.bot_username}`;
  const url = kind === 'channel' ? `${base}?startchannel&admin=${CHANNEL_RIGHTS}` : `${base}?startgroup=connect&admin=${GROUP_RIGHTS}`;
  return { text: t(L, kind === 'channel' ? 'add.channel' : 'add.group'), kb: [[{ text: plain(L, kind === 'channel' ? 'b.choose_channel' : 'b.choose_group'), url }], back(L, 'm:home')] };
}
export async function my(user, prefix = 'c') {
  const L = user.lang; const rows = await communitiesOf(user.id);
  if (!rows.length) return { text: t(L, 'my.empty'), kb: [[btn(plain(L, 'menu.addg'), 'm:addg'), btn(plain(L, 'menu.addc'), 'm:addc')], back(L, 'm:home')] };
  const icon = { active: '🟢', no_rights: '🟡', left: '⚪️', suspended: '🔴' };
  return { text: t(L, prefix === 'c' ? 'my.title' : 'my.stats'), kb: [...rows.slice(0, 40).map((r) => [btn(`${icon[r.status] ?? ''} ${r.type === 'channel' ? '📣' : '👥'} ${cut(r.title, 40)}`, `${prefix}:${r.chat_id}`)]), back(L, 'm:home')] };
}

export function community({ c, role }, L) {
  const miss = modulesFor(c.type).filter((m) => Array.isArray(blocker(c, m.id)));
  const lines = [`<b>${esc(c.title)}</b>`, `${t(L, 'com.type')}: ${t(L, `type.${c.isForum ? 'forum' : c.type}`)}`, `${t(L, 'com.status')}: ${t(L, `cs.${c.status}`)}`, `${t(L, 'com.role')}: ${t(L, `role.${role}`)}`,
    `${t(L, 'com.profile')}: ${c.profile ? t(L, `prof.${c.profile}`) : '—'}`, c.linkedChatId ? t(L, 'com.linked') : '',
    miss.length ? `\n⚠️ ${t(L, 'com.missing', { list: [...new Set(miss.flatMap((m) => blocker(c, m.id)))].map((r) => plain(L, `right.${r}`)).join(', ') })}` : ''];
  const kb = role === 'moderator' ? grid([btn(plain(L, 'b.reports'), `rp:${c.id}`)]) : [
    ...grid([btn(plain(L, 'b.modules'), `cm:${c.id}`), btn(plain(L, 'b.profile'), `pr:${c.id}`), btn(plain(L, 'b.lists'), `ls:${c.id}`), btn(plain(L, 'b.stats'), `st:${c.id}:7d`),
      btn(plain(L, 'b.reports'), `rp:${c.id}`), btn(plain(L, 'b.audit'), `au:${c.id}`), btn(plain(L, 'b.responses'), `rs:${c.id}`), btn(plain(L, 'b.calendar'), `ca:${c.id}`),
      btn(plain(L, 'b.lang'), `cl:${c.id}`), btn(plain(L, 'b.refresh'), `rf:${c.id}`)]),
    ...(role === 'owner' ? [[btn(plain(L, 'b.roles'), `ro:${c.id}`), btn(plain(L, 'b.log'), `lg:${c.id}`)], [btn(plain(L, 'b.danger'), `dg:${c.id}`)]] : [])];
  return { text: lines.filter(Boolean).join('\n'), kb: [...kb, back(L, 'm:my')] };
}
export const modules = (c, L) => ({
  text: `<b>${esc(c.title)}</b>\n${t(L, 'mods.title')}`,
  kb: [...grid(moduleList(c).map((m) => { const b = blocker(c, m.id); return btn(`${b ? '🔒' : onoff(mod(c, m.id).on)} ${plain(L, `m.${m.id}`)}`, `cm:${c.id}:${m.id}`); })), back(L, `c:${c.id}`)],
});
export function fieldValue(f, v, L) {
  const u = units(L);
  if (f.type === 'bool') return onoff(v);
  if (f.type === 'int') return f.unit ? (v === 0 ? plain(L, 'off') : humanDuration(v * { s: 1, m: 60, h: 3600, d: 86400 }[f.unit], u)) : String(v);
  if (f.type === 'select') return plain(L, `o.${v}`);
  if (f.type === 'multi') return String(v.length);
  if (f.type === 'media') return v ? '📎' : '—';
  return v ? cut(stripTags(v).replace(/\s+/g, ' '), 18) : plain(L, 'default');
}
export const fieldLabel = (modId, f, L) => plain(L, f.label ?? `f.${modId}.${f.key}`);
const PAGE = 9;
export function moduleScreen(c, id, L, page = 0) {
  const def = moduleById(id); const { on, cfg } = mod(c, id); const why = blocker(c, id);
  const lines = [`${def.icon} <b>${t(L, `m.${id}`)}</b> · ${esc(c.title)}`, t(L, `d.${id}`)];
  if (why) lines.push(`\n🔒 ${Array.isArray(why) ? t(L, 'lock.rights', { list: why.map((r) => plain(L, `right.${r}`)).join(', ') }) : t(L, `lock.${why}`)}`);
  if (id === 'moderation' && cfg.observe) lines.push(`\n👁 ${t(L, 'observe.on')}`);
  const kb = [];
  if (!def.core && (!why || Array.isArray(why))) kb.push([btn(plain(L, on ? 'b.turn_off' : 'b.turn_on'), `mt:${c.id}:${id}:${on ? 0 : 1}`)]);
  def.fields.slice(page * PAGE, (page + 1) * PAGE).forEach((f, k) => {
    const i = page * PAGE + k; const v = cfg[f.key]; const label = `${fieldLabel(id, f, L)}: ${fieldValue(f, v, L)}`;
    const data = f.type === 'bool' ? `fb:${c.id}:${id}:${i}:${v ? 0 : 1}` : f.type === 'select' ? `fs:${c.id}:${id}:${i}:${(f.options.indexOf(v) + 1) % f.options.length}` : f.type === 'multi' ? `fm:${c.id}:${id}:${i}` : `fe:${c.id}:${id}:${i}`;
    kb.push([btn(label, data)]);
  });
  const pages = Math.ceil(def.fields.length / PAGE);
  if (pages > 1) kb.push([...(page ? [btn('‹', `cm:${c.id}:${id}:${page - 1}`)] : []), btn(`${page + 1}/${pages}`, `cm:${c.id}:${id}:${page}`), ...(page < pages - 1 ? [btn('›', `cm:${c.id}:${id}:${page + 1}`)] : [])]);
  if (id === 'welcome') kb.push([btn(plain(L, 'b.preview'), `wp:${c.id}`)]);
  if (id === 'responses') kb.push([btn(plain(L, 'b.responses'), `rs:${c.id}`)]);
  kb.push(back(L, `cm:${c.id}`));
  return { text: lines.join('\n'), kb };
}
export function multiScreen(c, id, i, L) {
  const f = moduleById(id).fields[i]; const v = mod(c, id).cfg[f.key];
  return { text: `<b>${esc(fieldLabel(id, f, L))}</b>`, kb: [...grid(f.options.map((o, k) => btn(`${onoff(v.includes(o))} ${plain(L, `ct.${o}`)}`, `fm:${c.id}:${id}:${i}:${k}:${v.includes(o) ? 0 : 1}`))), back(L, `cm:${c.id}:${id}:${Math.floor(i / PAGE)}`)] };
}
export const profiles = (c, L) => ({
  text: `<b>${t(L, 'prof.title')}</b>\n\n${Object.keys(PROFILES).map((k) => `<b>${t(L, `prof.${k}`)}</b> — ${t(L, `prof.${k}.d`)}`).join('\n')}`,
  kb: [...grid(Object.keys(PROFILES).map((k) => btn(`${c.profile === k ? '✅ ' : ''}${plain(L, `prof.${k}`)}`, `pr:${c.id}:${k}`))), back(L, `c:${c.id}`)],
});
export async function listMenu(c, L) {
  const l = await lists(c.id);
  return { text: `<b>${t(L, 'b.lists')}</b> · ${esc(c.title)}`, kb: [...LIST_KINDS.map((k) => [btn(`${plain(L, `lk.${k}`)} (${l[k].size})`, `ls:${c.id}:${k}`)]), back(L, `c:${c.id}`)] };
}
export async function listScreen(c, kind, L) {
  const rows = await all(sql`SELECT id, value, expires_at FROM list_entries WHERE chat_id = ${c.id} AND kind = ${kind} AND (expires_at IS NULL OR expires_at > ${now()}) ORDER BY id DESC LIMIT 30`);
  return { text: `<b>${t(L, `lk.${kind}`)}</b>\n${t(L, `lh.${kind}`)}\n\n${rows.length ? t(L, 'list.tap') : t(L, 'empty')}`,
    kb: [[btn(plain(L, 'b.add'), `la:${c.id}:${kind}`)], ...rows.map((r) => [btn(`✖️ ${cut(r.value, 40)}${r.expires_at ? ` · ${fmt(r.expires_at, c.tz)}` : ''}`, `lr:${c.id}:${r.id}`)]), back(L, `ls:${c.id}`)] };
}
export async function statsScreen(c, name, L) {
  const n = await tryApi('getChatMemberCount', { chat_id: c.id });
  const o = await overview(c, period(name, c.tz), { members: n.ok ? n.result : null });
  const P = ['today', 'yesterday', '7d', '30d', 'month'];
  return { text: statsText(c, o, L, name), kb: [...grid(P.map((k) => btn(`${k === name ? '• ' : ''}${plain(L, `p.${k}`)}`, `st:${c.id}:${k}`)), 3), [btn(plain(L, 'b.csv'), `sx:${c.id}:${name}`)], back(L, `c:${c.id}`)] };
}
export async function reportsScreen(c, L) {
  const rows = [...await listReports(c.id, { status: 'open', limit: 10 }), ...await listReports(c.id, { status: 'in_review', limit: 10 })];
  return { text: `<b>${t(L, 'b.reports')}</b> · ${esc(c.title)}\n${rows.length ? '' : t(L, 'empty')}`, kb: [...rows.map((r) => [btn(`#${r.id} · ${plain(L, `cat.${r.category}`)} · ${cut(r.target_name ?? r.target_id, 20)}`, `rv:${r.id}`)]), back(L, `c:${c.id}`)] };
}
/** «75: gambling, tme» → названия правил на языке пользователя. */
const ruleWords = (s, L) => (/^\d+: /.test(s) ? s.replace(/[a-z_]+/g, (k) => (has(`rule.${k}`) ? plain(L, `rule.${k}`) : k)) : s.startsWith('content: ') ? plain(L, `ct.${s.slice(9)}`) : s);
export async function auditScreen(c, L) {
  const rows = await all(sql`SELECT * FROM audit_logs WHERE chat_id = ${c.id} ORDER BY id DESC LIMIT 15`);
  return { text: `<b>${t(L, 'b.audit')}</b> · ${esc(c.title)}\n\n${rows.map((r) => `<code>${fmt(r.created_at, c.tz)}</code> ${t(L, `op.${r.op}`)}${r.target ? ` → ${esc(r.target)}` : ''}${r.reason ? `\n<i>${esc(cut(ruleWords(r.reason, L), 100))}</i>` : ''}`).join('\n') || t(L, 'empty')}`, kb: [back(L, `c:${c.id}`)] };
}
export async function rolesScreen(c, L) {
  const rows = await adminsOf(c.id);
  return { text: `<b>${t(L, 'b.roles')}</b> · ${esc(c.title)}\n${t(L, 'roles.hint')}`, kb: [...rows.map((a) => [btn(`${cut(a.first_name ?? a.user_id, 24)} — ${plain(L, `role.${a.tg_status === 'creator' ? 'owner' : a.role ?? 'admin'}`)}`, a.tg_status === 'creator' ? `ro:${c.id}` : `ro:${c.id}:${a.user_id}:${(a.role ?? 'admin') === 'admin' ? 'm' : 'a'}`)]), back(L, `c:${c.id}`)] };
}
export async function logScreen(c, user) {
  const L = user.lang; const rows = (await communitiesOf(user.id)).filter((r) => r.chat_id !== c.id && r.status === 'active');
  return { text: `<b>${t(L, 'b.log')}</b>\n${t(L, 'log.hint')}`, kb: [...rows.slice(0, 20).map((r) => [btn(`${c.logChatId === r.chat_id ? '✅ ' : ''}${cut(r.title, 40)}`, `lg:${c.id}:${r.chat_id}`)]), ...(c.logChatId ? [[btn(plain(L, 'b.log_off'), `lg:${c.id}:0`)]] : []), back(L, `c:${c.id}`)] };
}
export const dangerScreen = (c, L) => ({ text: `<b>${t(L, 'b.danger')}</b> · ${esc(c.title)}\n${t(L, 'danger.hint')}`, kb: [[btn(plain(L, 'b.reset'), `dq:${c.id}:reset`)], [btn(plain(L, 'b.erase'), `dq:${c.id}:erase`)], back(L, `c:${c.id}`)] });
export const confirmScreen = (c, what, L) => ({ text: t(L, `confirm.${what}`, { chat: c.title }), kb: [[btn(plain(L, 'b.yes'), `dy:${c.id}:${what}`)], back(L, `dg:${c.id}`)] });
export const langCommunity = (c, L) => ({ text: `<b>${t(L, 'b.lang')}</b> · ${esc(c.title)}\n${t(L, 'com.lang_hint')}`, kb: [
  Object.entries(LANG_NAMES).map(([k, v]) => btn(`${c.lang === k ? '✅ ' : ''}${v}`, `cl:${c.id}:c:${k}`)), Object.entries(LANG_NAMES).map(([k, v]) => btn(`🔔 ${c.notifyLang === k ? '✅ ' : ''}${v}`, `cl:${c.id}:n:${k}`)), back(L, `c:${c.id}`)] });
export async function responsesScreen(c, L) {
  const rows = await listResponses(c.id);
  return { text: `<b>${t(L, 'b.responses')}</b> · ${esc(c.title)}\n${t(L, 'resp.hint')}`, kb: [[btn(plain(L, 'b.add'), `ry:${c.id}`)], ...rows.slice(0, 30).map((r) => [btn(`${onoff(r.enabled)} ${plain(L, `tr.${r.trigger}`)}: ${cut(r.pattern, 24)}`, `re:${c.id}:${r.id}:${r.enabled ? 0 : 1}`), btn('🗑', `rd:${c.id}:${r.id}`)]), back(L, `c:${c.id}`)] };
}
export async function calendarScreen(c, L) {
  const items = await calendar(c.id, now() - 7 * 86400, now() + 30 * 86400);
  return { text: `<b>${t(L, 'b.calendar')}</b> · ${esc(c.title)}\n\n${items.slice(-25).map((x) => `<code>${fmt(x.at, c.tz)}</code> ${t(L, `ps.${x.status}`)} — ${esc(cut(stripTags(x.text ?? ''), 40)) || `#${x.id}`}`).join('\n') || t(L, 'empty')}`, kb: [[btn(plain(L, 'b.new_post'), 'pn')], back(L, `c:${c.id}`)] };
}

// ── Инструменты, публикации, медиа ───────────────────────────────────────────
export const tools = (L) => ({ text: t(L, 'tools.title'), kb: [[btn(plain(L, 'b.posts'), 'pl')], [btn(plain(L, 'b.files'), 'mf'), btn(plain(L, 'b.bookmarks'), 'mb')], back(L, 'm:home')] });
export async function postsScreen(user) {
  const L = user.lang; const rows = (await listPosts(user.id)).filter((r) => ['draft', 'scheduled'].includes(r.status));
  return { text: `<b>${t(L, 'b.posts')}</b>\n${rows.length ? '' : t(L, 'empty')}`, kb: [[btn(plain(L, 'b.new_post'), 'pn')], ...rows.slice(0, 25).map((r) => [btn(`${r.status === 'scheduled' ? `🕒 ${fmt(r.run_at, r.tz)}` : '📝'} ${cut(stripTags(r.text ?? '') || `#${r.id}`, 28)}`, `p:${r.id}`)]), back(L, 'm:tools')] };
}
export async function postScreen(id, user) {
  const L = user.lang; const p = await getPost(id, user.id); const u = units(L);
  const text = [`<b>${t(L, 'post.title', { id })}</b> · ${t(L, `ps.${p.status}`)}`, p.text ? `<i>${esc(cut(stripTags(p.text), 200))}</i>` : t(L, 'post.no_text'),
    `📎 ${p.media.length} · 👥 ${p.targets.map((x) => esc(cut(x.title, 20))).join(', ') || '—'}`, `🕒 ${p.runAt ? fmt(p.runAt, p.tz) : '—'} (${p.tz})`].join('\n');
  if (['done', 'cancelled'].includes(p.status)) return { text, kb: [[btn(plain(L, 'b.delete'), `pd:${id}`)], back(L, 'pl')] };
  const flag = (k) => btn(`${onoff(p[k])} ${plain(L, `post.${k}`)}`, `pf:${id}:${k}:${p[k] ? 0 : 1}`);
  const DEL = [0, 1, 6, 12, 24, 47]; const REP = ['none', 'daily', 'weekly', 'monthly'];
  return { text, kb: [[btn(plain(L, 'post.content'), `pe:${id}:text`), btn(plain(L, 'post.buttons'), `pe:${id}:buttons`)], [btn(plain(L, 'post.targets'), `pt:${id}`), btn(plain(L, 'post.clear_media'), `pm:${id}`)],
    [btn(`🔁 ${plain(L, `rep.${p.repeat}`)}`, `pr2:${id}:${REP[(REP.indexOf(p.repeat) + 1) % 4]}`), btn(`🗑 ${p.deleteAfter ? `${p.deleteAfter} ${u.h}` : plain(L, 'post.keep')}`, `pa:${id}:${DEL[(DEL.indexOf(p.deleteAfter) + 1) % DEL.length]}`)],
    [flag('pin'), flag('silent'), flag('sign')], [btn(plain(L, 'b.preview'), `pv:${id}`), btn(plain(L, 'post.time'), `pe:${id}:time`)],
    p.status === 'scheduled' ? [btn(plain(L, 'post.cancel'), `pc:${id}`)] : [btn(plain(L, 'post.now'), `pq:${id}`), btn(plain(L, 'b.delete'), `pd:${id}`)], back(L, 'pl')] };
}
export async function postTargets(id, user) {
  const L = user.lang; const p = await getPost(id, user.id); const on = new Set(p.targets.map((x) => x.chat_id));
  const rows = (await communitiesOf(user.id)).filter((r) => r.status === 'active' && (r.tg_status === 'creator' || r.role !== 'moderator'));
  return { text: t(L, 'post.choose_targets'), kb: [...rows.slice(0, 40).map((r) => [btn(`${onoff(on.has(r.chat_id))} ${cut(r.title, 40)}`, `pt:${id}:${r.chat_id}:${on.has(r.chat_id) ? 0 : 1}`)]), back(L, `p:${id}`)] };
}
export async function filesScreen(user) {
  const L = user.lang; const rows = await listFiles(user.id, 25);
  return { text: `<b>${t(L, 'b.files')}</b>\n${t(L, 'media.hint')}${rows.length ? '' : `\n\n${t(L, 'empty')}`}`, kb: [...rows.map((f) => [btn(`${plain(L, `ct.${f.kind}`)} ${cut(f.name ?? `#${f.id}`, 24)}`, `mr:${f.id}`), btn('🗑', `mx:${f.id}`)]), back(L, 'm:tools')] };
}
export async function bookmarksScreen(user) {
  const L = user.lang; const rows = await listBookmarks(user.id, 25);
  return { text: `<b>${t(L, 'b.bookmarks')}</b>\n${t(L, 'bm.hint')}${rows.length ? '' : `\n\n${t(L, 'empty')}`}`, kb: [...rows.map((b) => [{ text: `${plain(L, `pf.${b.platform}`)}: ${cut(b.url.replace(/^https?:\/\/(www\.)?/, ''), 28)}`, url: b.url }, btn('🗑', `bx:${b.id}`)]), back(L, 'm:tools')] };
}
export const settings = (user) => { const L = user.lang; return { text: `<b>${t(L, 'menu.set')}</b>\n${t(L, 'set.hint')}`, kb: [Object.entries(LANG_NAMES).map(([k, v]) => btn(`${user.lang === k ? '✅ ' : ''}${v}`, `l:${k}`)), [btn(`${onoff(user.notifyOptIn)} ${plain(L, 'set.notify')}`, `nt:${user.notifyOptIn ? 0 : 1}`)], back(L, 'm:home')] }; };
/** Кратко о данных и ссылка на полную политику: страница privacy.html рядом с Mini App. */
export async function privacy(L) {
  const { mini_app_url: base } = await platform();
  const link = base ? [[{ text: plain(L, 'b.policy'), url: `${base.replace(/\/+$/, '')}/privacy.html#${L}` }]] : [];
  return { text: t(L, 'privacy'), kb: [...link, back(L, 'm:home')] };
}
export const simple = (L, key) => ({ text: t(L, key), kb: [back(L, 'm:home')] });
export async function superScreen(L) {
  const s = await one(sql`SELECT (SELECT count(*) FROM communities) AS total, (SELECT count(*) FROM communities WHERE status = 'active') AS active, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM error_logs WHERE created_at > ${now() - 86400}) AS errors`);
  return { text: t(L, 'super.text', s), kb: [back(L, 'm:home')] };
}
