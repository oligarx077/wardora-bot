// Участники, предупреждения и ограничения, жалобы, автоответы, журнал, аналитика.
import { S, T, h, call, go, reload, current, render, toast, act, sheet, confirm, date, who } from './core.js';
import { header, section, row, tag, note, button, switchRow, select, field, chips, tile, empty, bars, chartCard } from './ui.js';
const cid = () => S.community.community.id; const place = () => S.community.community.title;
const canModerate = () => S.community.community.type !== 'channel';

export async function memberSheet(u) {
  const x = await call('members', { chatId: cid(), view: 'card', userId: u.user_id }); const reason = h('input', { maxlength: 300 }); const hours = h('input', { type: 'number', min: 1, max: 8760, inputmode: 'numeric' });
  sheet(who(u), (close) => {
    const run = (action, extra = {}) => async (b) => { if (['ban', 'kick'].includes(action) && !(await confirm(T('w.confirm_action', { action: T(`cmd.${action}`), name: who(u) })))) return; const n = Number(hours.value); const r = await act(b, () => call('members', { chatId: cid(), action, userId: u.user_id, reason: reason.value || undefined, ...(['mute', 'ban'].includes(action) ? { seconds: Math.round(n * 3600) } : {}), ...extra }), T('done')); if (r) { close(); reload(); } };
    const admin = ['creator', 'administrator'].includes(x.status);
    return [h('p', { class: 'hint' }, [u.username ? `@${u.username}` : null, `ID ${u.user_id}`, x.status ? T(`st.${x.status}`) : T('unknown'), `${T('w.warnings')}: ${x.warns}`].filter(Boolean).join(' · ')), u.rules_ack_at ? h('p', { class: 'hint' }, `${T('w.ack')}: ${date(u.rules_ack_at)}`) : null,
      x.warnings.length ? section(T('w.warnings'), x.warnings.slice(0, 5).map((w) => row({ title: w.reason || '—', sub: date(w.created_at), end: w.revoked_at ? '—' : '●' }))) : null,
      !canModerate() || admin ? null : [h('div', { class: 'card', style: 'margin-top:12px' }, field(T('reason'), reason), field(T('w.hours_label'), hours)), h('div', { class: 'btns' }, button(T('cmd.warn'), run('warn'), 'alt'), x.warns ? button(T('cmd.unwarn'), run('unwarn'), 'alt') : null, x.status === 'restricted' ? button(T('cmd.unmute'), run('unmute', { force: true }), 'alt') : button(T('cmd.mute'), run('mute'), 'alt'), x.status === 'kicked' ? button(T('cmd.unban'), run('unban'), 'alt') : [button(T('cmd.kick'), run('kick'), 'danger'), button(T('cmd.ban'), run('ban'), 'danger')])]];
  });
}
const open = (u) => () => memberSheet(u).catch((e) => toast(e.message, true));

async function members() {
  const list = h('div', {}); let seq = 0;
  const load = async (q) => { const my = ++seq; try { const { items } = await call('members', { chatId: cid(), q }); if (my === seq) list.replaceChildren(items.length ? h('div', { class: 'card' }, items.map((u) => row({ mark: who(u).slice(0, 1).toUpperCase(), title: who(u), sub: [u.username ? `@${u.username}` : `ID ${u.user_id}`, u.last_seen ? date(u.last_seen) : null].filter(Boolean).join(' · '), end: u.status === 'member' ? '' : T(`st.${u.status}`), onclick: open(u) }))) : empty()); } catch (e) { toast(e.message, true); } };
  let t; await load(''); return [header(T('w.members'), place()), h('p', { class: 'lead' }, T('w.members_d')), h('input', { type: 'search', placeholder: T('w.search'), 'aria-label': T('w.search'), style: 'margin-bottom:12px', oninput: (e) => { clearTimeout(t); t = setTimeout(() => load(e.target.value), 300); } }), list];
}
async function sanctions({ view = 'warnings' }) {
  const { items } = await call('members', { chatId: cid(), view });
  return [header(T('w.sanctions'), place()), chips([['warnings', T('w.warnings')], ['restrictions', T('w.restrictions')]], view, (v) => { current().params = { view: v }; render(true); }),
    items.length ? h('div', { class: 'card' }, items.map((x) => row({ mark: who(x).slice(0, 1).toUpperCase(), title: who(x), sub: view === 'warnings' ? date(x.last) : `${T(`o.${x.kind}`)} · ${T(`w.source.${x.source}`)}${x.reason ? ` · ${x.reason}` : ''}`, end: view === 'warnings' ? String(x.warns) : x.until ? `${T('w.until')} ${date(x.until)}` : T('u.forever'), onclick: open(x) }))) : empty()];
}
async function reports({ status = 'open' }) {
  const { items } = await call('reports', { chatId: cid(), status: status === 'all' ? null : status }); const KIND = { open: 'warn', in_review: 'warn', resolved: 'ok', dismissed: '' };
  const card = (r) => sheet(T('rep.title', { id: r.id }), (close) => [h('div', { class: 'card' }, row({ title: T('rep.category'), end: T(`cat.${r.category}`) }), row({ title: T('rep.target'), end: r.target_name ?? String(r.target_id ?? '—') }), row({ title: T('rep.reporter'), end: r.reporter_name ?? String(r.reporter_id) }), row({ title: T('rep.date'), end: date(r.created_at) }), r.action ? row({ title: T('audit.result'), end: T(`ra.${r.action}`) }) : null),
    r.link ? h('div', { class: 'btns' }, button(T('rep.open'), () => window.Telegram.WebApp.openTelegramLink(r.link), 'alt')) : null,
    ['open', 'in_review'].includes(r.status) ? h('div', { class: 'btns' }, ['review', 'dismiss', 'delete', ...(r.target_id > 0 ? ['warn', 'mute', 'ban'] : [])].filter((a) => !(a === 'review' && r.status === 'in_review')).map((a) => button(T(`ra.${a}`), async (b) => { if (a === 'ban' && !(await confirm(T('w.confirm_action', { action: T('ra.ban'), name: r.target_name ?? r.target_id })))) return; if (await act(b, () => call('reports', { chatId: cid(), action: a, id: r.id }), T('done'))) { close(); reload(); } }, ['delete', 'ban'].includes(a) ? 'danger' : 'alt'))) : null]);
  return [header(T('b.reports'), place()), chips([...['open', 'in_review', 'resolved', 'dismissed'].map((s) => [s, T(`rs.${s}`)]), ['all', T('w.all')]], status, (s) => { current().params = { status: s }; render(true); }), items.length ? h('div', { class: 'card' }, items.map((r) => row({ title: `${T(`cat.${r.category}`)} · ${r.target_name ?? r.target_id ?? '—'}`, sub: `#${r.id} · ${date(r.created_at)}`, end: tag(T(`rs.${r.status}`), KIND[r.status]), onclick: () => card(r) }))) : empty(), h('div', { class: 'btns' }, button(T('w.settings'), () => go('module', { id: 'reports' }), 'alt'))];
}

async function responses() {
  const { items } = await call('responses', { chatId: cid() }); const on = S.community.modules.responses.on;
  const save = async (item, close) => { await call('responses', { chatId: cid(), action: 'save', item }); close?.(); await reload(); };
  const editor = (r) => sheet(r.id ? T('m.responses') : T('w.new_response'), (close) => {
    const f = { ...r }; const inp = (k, props = {}) => h('input', { value: f[k] ?? '', ...props, oninput: (e) => { f[k] = props.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value; } }); const area = (k) => h('textarea', { value: f[k] ?? '', oninput: (e) => { f[k] = e.target.value; } }); const hoursOf = (k) => select(f[k] ?? '', [['', T('w.always')], ...Array.from({ length: 24 }, (_, i) => [i, `${String(i).padStart(2, '0')}:00`])], (v) => { f[k] = v === '' ? null : Number(v); }, T('w.hours'));
    return [h('div', { class: 'card' }, field(T('w.trigger'), select(f.trigger, ['exact', 'contains', 'prefix', 'command', 'button'].map((k) => [k, T(`tr.${k}`)]), (v) => { f.trigger = v; }, T('w.trigger'))), field(T('w.pattern'), inp('pattern', { maxlength: 100 })), field(T('w.reply'), area('text'), T('w.html_hint')), field(T('post.buttons'), area('buttons'), T('ask.buttons')), field(T('w.cooldown'), inp('cooldown', { type: 'number', min: 0, max: 86400 })), field(T('w.delete_after'), inp('deleteAfter', { type: 'number', min: 0, max: 169200 })), field(`${T('w.hours')}: ${T('w.from')}`, hoursOf('hourFrom')), field(`${T('w.hours')}: ${T('w.to')}`, hoursOf('hourTo')), f.media ? row({ title: T('w.media'), sub: T(`ct.${f.media.kind}`), end: T('w.attached') }) : null),
      h('div', { class: 'btns' }, r.id ? button(T('b.delete'), async (b) => { if (await confirm(T('w.delete_confirm'))) await act(b, async () => { await call('responses', { chatId: cid(), action: 'delete', id: r.id }); close(); await reload(); }); }, 'danger') : null, button(T('w.save'), (b) => act(b, () => save({ ...f, cooldown: f.cooldown ?? 0, deleteAfter: f.deleteAfter ?? 0 }, close), T('saved'))))];
  });
  return [header(T('b.responses'), place(), button(T('b.add'), () => editor({ trigger: 'contains', pattern: '', text: '', buttons: '', cooldown: 10, deleteAfter: 0, hourFrom: null, hourTo: null, enabled: true }))), on ? null : note(T('e.module_off')), h('div', { class: 'card', style: 'margin-bottom:12px' }, row({ title: T('w.settings'), onclick: () => go('module', { id: 'responses' }) })),
    items.length ? h('div', { class: 'card' }, items.map((r) => { const e = switchRow(`${T(`tr.${r.trigger}`)}: ${r.pattern}`, r.enabled, async (v) => { try { await call('responses', { chatId: cid(), action: 'save', item: { ...r, enabled: v } }); r.enabled = v; return true; } catch (x) { toast(x.message, true); return false; } }, { sub: r.text.replace(/<[^>]+>/g, '').slice(0, 90) || (r.media ? T(`ct.${r.media.kind}`) : '') }); const m = e.querySelector('.main'); m.setAttribute('role', 'button'); m.tabIndex = 0; m.style.cursor = 'pointer'; m.onclick = () => editor(r); m.onkeydown = (k) => { if (k.key === 'Enter') editor(r); }; return e; })) : empty()];
}

/** Коды правил в причине («75: gambling, tme») показываем словами. */
const why = (s) => (/^\d+: /.test(s ?? '') ? s.replace(/[a-z_]+/g, (k) => (`rule.${k}` in S.boot.dict ? T(`rule.${k}`) : k)) : s?.startsWith('content: ') ? T(`ct.${s.slice(9)}`) : s);
async function audit() {
  const box = h('div', { class: 'card' }); let last = null; const more = button(T('w.more'), (b) => act(b, load), 'alt wide');
  async function load() { const { items } = await call('audit', { chatId: cid(), before: last }); box.append(...items.map((r) => row({ title: T(`op.${r.op}`), sub: [date(r.created_at), r.actor_id ? r.actor_name ?? String(r.actor_id) : T('audit.auto'), r.target ? `→ ${r.target}` : null, why(r.reason)].filter(Boolean).join(' · '), end: r.result !== 'ok' ? h('span', { style: 'overflow-wrap:anywhere;font-size:13px' }, r.result) : undefined }))); last = items.at(-1)?.id ?? last; more.hidden = items.length < 50; }
  await load(); return [header(T('b.audit'), place()), box.childElementCount ? box : empty(), h('div', { class: 'btns' }, more)];
}

async function analytics({ name = '7d', from, to }) {
  const a = await call('analytics', { chatId: cid(), name, from, to }); const v = a.current.values; const p = a.previous?.values ?? {}; const pick = (n, extra = {}) => { current().params = { name: n, ...extra }; render(true); }; const group = S.community.community.type !== 'channel';
  const keys = ['messages', 'active', 'joins', 'leaves', 'growth', 'deleted', 'spam', 'ads', 'flood', 'warnings', 'mutes', 'kicks', 'bans', 'reports', 'posts']; const css = getComputedStyle(document.documentElement); const c1 = css.getPropertyValue('--c1'), c2 = css.getPropertyValue('--c2');
  const days = a.series.map((d) => ({ ...d, label: `${d.day.slice(8)}.${d.day.slice(5, 7)}`, full: `${d.day.slice(8)}.${d.day.slice(5, 7)}.${d.day.slice(0, 4)}` })); const has = (...k) => days.some((d) => k.some((x) => d[x])); const none = () => h('p', { class: 'hint' }, T('w.no_data'));
  const f = h('input', { type: 'date', value: from ?? a.period.from }), t = h('input', { type: 'date', value: to ?? a.period.to }); const wd = T('w.weekdays').split(',');
  return [header(T('b.stats'), place()), chips(['today', 'yesterday', '7d', '30d', 'month', 'custom'].map((k) => [k, T(`p.${k}`)]), name, (k) => (k === 'custom' ? pick('custom', { from: a.period.from, to: a.period.to }) : pick(k))),
    name === 'custom' ? h('div', { class: 'card', style: 'margin-bottom:12px' }, field(T('w.from'), f), field(T('w.to'), t), h('div', { class: 'pad' }, button(T('w.apply'), () => pick('custom', { from: f.value, to: t.value }), 'wide'))) : null, a.current.complete ? null : note(T('incomplete', { day: a.since }), 'info'),
    h('div', { class: 'tiles' }, tile(T('mt.members'), a.members), keys.map((k) => tile(T(`mt.${k}`), v[k], p[k]))), a.previous ? h('p', { class: 'hint', style: 'margin:8px 4px' }, `▲▼ ${T('w.vs_prev')}: ${a.previousPeriod.from} — ${a.previousPeriod.to}`) : null,
    group ? chartCard(T('w.messages_day'), has('messages') ? bars(days, [{ key: 'messages', color: c1, label: T('mt.messages') }]) : none()) : null, chartCard(T('w.joins_day'), has('joins', 'leaves') ? bars(days, [{ key: 'joins', color: c1, label: T('mt.joins') }, { key: 'leaves', color: c2, label: T('mt.leaves') }]) : none()),
    group ? [chartCard(T('w.violations_day'), has('violations') ? bars(days, [{ key: 'violations', color: c2, label: T('w.violations_day') }]) : none()), h('div', { class: 'split' }, h('div', {}, chartCard(T('st_hours'), has('messages') ? bars(a.hours.map((n, i) => ({ label: String(i), full: `${String(i).padStart(2, '0')}:00`, n })), [{ key: 'n', color: c1, label: T('mt.messages') }], { every: 3 }) : none())), h('div', {}, chartCard(T('w.by_week'), has('messages') ? bars(a.week.map((n, i) => ({ label: wd[i], n })), [{ key: 'n', color: c1, label: T('mt.messages') }]) : none())))] : null,
    h('div', { class: 'btns' }, button(T('b.csv'), (b) => act(b, () => call('analytics', { chatId: cid(), name, from, to, exportFile: true }), T('w.sent_chat')), 'alt'), button(T('m.analytics'), () => go('module', { id: 'analytics' }), 'alt'))];
}
export const peopleViews = { members, sanctions, reports, responses, audit, analytics };
