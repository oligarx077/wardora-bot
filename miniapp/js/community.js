// Экраны сообщества: обзор, безопасность, модули, списки, общие настройки.
import { S, T, h, call, go, reload, current, toast, act, sheet, confirm, setGuard, $, render } from './core.js';
import { header, section, row, tag, note, button, toggle, switchRow, select, selectRow, field, chips, tile, empty, riskScale, actions, body, main } from './ui.js';

const PROTECT = ['moderation', 'antispam', 'antiads', 'antiflood', 'antiraid', 'captcha', 'joinreq', 'cleaner', 'content'];
const def = (id) => S.boot.modules.find((m) => m.id === id);
const TAG = { active: 'ok', no_rights: 'warn', left: '', suspended: 'bad' };
const rights = (list) => [...new Set(list)].map((r) => T(`right.${r}`)).join(', ');
export const load = async (id) => { S.community = await call('community', { chatId: id }); return S.community; };
export const can = (what) => ({ settings: S.community.role !== 'moderator', roles: S.community.role === 'owner' })[what];
const place = () => S.community.community.title;

const reason = (b) => (Array.isArray(b) ? T('lock.rights', { list: rights(b) }) : T(`lock.${b}`));
async function toggleModule(id, on) {
  try { Object.assign(S.community.modules[id], await call('saveModule', { chatId: S.community.community.id, id, enabled: on })); toast(T('saved')); return true; } catch (e) { toast(e.message, true); return false; }
}
const moduleRow = (id) => {
  const m = S.community.modules[id]; if (!m) return null; const d = def(id); const hard = typeof m.blocker === 'string';
  const open = h('button', { class: 'main', type: 'button', onclick: () => go('module', { id }) }, ...main(T(`m.${id}`), m.blocker ? reason(m.blocker) : T(`d.${id}`)).childNodes);
  return h('div', { class: 'row' }, h('span', { class: 'ico', 'aria-hidden': 'true' }, d.icon), open, d.core ? h('span', { class: 'chev', 'aria-hidden': 'true' }) : toggle(m.on, (v) => toggleModule(id, v), { label: T(`m.${id}`), disabled: hard }));
};

async function community({ id }) {
  const x = await load(id); const { community: c, modules, stats, role } = x; const active = c.status === 'active'; const full = role !== 'moderator';
  const missing = Object.values(modules).flatMap((m) => (Array.isArray(m.blocker) ? m.blocker : [])); const nav = (key, icon, view, end) => row({ icon, title: T(key), end, onclick: () => go(view) });
  const v = stats.current.values; const p = stats.previous?.values ?? {}; const group = c.type !== 'channel';
  return [
    header(c.title, `${T(`type.${c.isForum ? 'forum' : c.type}`)} · ${T(`role.${role}`)}`, tag(T(`cs.${c.status}`), TAG[c.status])),
    x.raid ? note(T('w.raid'), 'bad') : null, active && missing.length ? note(`${T('w.missing_rights')}: ${rights(missing)}`) : null, modules.moderation?.cfg.observe && active ? note(T('w.observe_d'), 'info', full ? () => go('module', { id: 'moderation' }) : null) : null, c.linkedChatId ? h('p', { class: 'hint', style: 'margin:0 4px 12px' }, T('com.linked')) : null,
    h('div', { class: 'tiles four' }, tile(T('mt.members'), stats.members), group ? tile(T('mt.messages'), v.messages, p.messages) : tile(T('mt.posts'), v.posts, p.posts), tile(T('mt.growth'), v.growth, p.growth), group ? tile(T('mt.deleted'), v.deleted, p.deleted) : tile(T('mt.joins'), v.joins, p.joins)),
    h('p', { class: 'hint', style: 'margin:8px 4px 0' }, T('w.today_d')),
    actions([
      group && full ? ['🛡', T('w.security'), () => go('security')] : null, group ? ['⚑', T('b.reports'), () => go('reports'), x.openReports || ''] : null, full ? ['🗓', T('b.posts'), () => go('posts')] : null,
      full ? ['📊', T('b.stats'), () => go('analytics')] : null, ['👥', T('w.members'), () => go('members')], full ? ['⚙️', T('w.general'), () => go('general')] : null]),
    h('div', { class: 'split' }, h('div', {},
      group ? section(T('w.group_protect'), nav('w.sanctions', '🔇', 'sanctions', x.muted || ''), full ? nav('b.lists', '📋', 'lists') : null) : null,
      full ? section(T('w.group_manage'), !group ? row({ icon: '🚪', title: T('m.joinreq'), onclick: () => go('module', { id: 'joinreq' }) }) : null, nav('b.audit', '🧾', 'audit')) : null),
    h('div', {},
      full ? section(T('w.group_content'), nav('b.calendar', '📅', 'calendar'), ...['welcome', 'rules', 'channel', 'publishing'].filter((m) => modules[m]).map((m) => row({ icon: def(m).icon, title: T(`m.${m}`), end: modules[m].blocker ? '🔒' : modules[m].on ? tag('', 'ok') : T('off'), onclick: () => go('module', { id: m }) })), group ? nav('b.responses', '💬', 'responses') : null) : null)),
  ];
}

async function security() {
  const { modules, community: c } = await load(S.community.community.id); const list = PROTECT.filter((id) => modules[id] && id !== 'moderation' && modules[id].blocker !== 'type'); const on = list.filter((id) => modules[id].on); const watch = modules.moderation.cfg.observe;
  return [header(T('w.security'), c.title), h('div', { class: 'card pad' }, h('strong', {}, T('w.security_d', { on: on.length, all: list.length })), h('div', { class: 'seg', 'aria-hidden': 'true' }, list.map((id) => h('i', { class: modules[id].on ? (watch ? 'watch' : 'on') : '' }))), h('p', { class: 'hint' }, watch ? T('w.observe_d') : `${T('com.profile')}: ${c.profile ? T(`prof.${c.profile}`) : '—'}`)),
    h('div', { class: 'card' }, switchRow(T('f.moderation.observe'), watch, async (v) => { try { await call('saveModule', { chatId: c.id, id: 'moderation', patch: { observe: v } }); reload(); return true; } catch (e) { toast(e.message, true); return false; } }), row({ title: T('b.profile'), end: c.profile ? T(`prof.${c.profile}`) : '—', onclick: () => go('general') })),
    h('div', { class: 'brief' }, section(T('b.modules'), PROTECT.map(moduleRow)))];
}

// ── Форма модуля: строится из реестра ────────────────────────────────────────
async function moduleView({ id }) {
  const { modules, community: c } = await load(S.community.community.id); const m = modules[id]; const d = def(id); const cfg = { ...m.cfg }; const patch = {};
  const scale = id === 'moderation' ? h('div', {}, riskScale(cfg)) : null;
  const dirty = () => {
    const n = Object.keys(patch).length; const bar = $('savebar'); bar.hidden = !n; if (!n) { setGuard(null); return; }
    bar.replaceChildren(h('div', {}, h('span', {}, T('w.unsaved')), button(T('b.cancel'), () => { setGuard(null); bar.hidden = true; render(true); }, 'alt'), button(T('w.save'), save))); setGuard(async () => confirm(T('w.unsaved'), { yes: T('w.discard') }));
  };
  const save = (b) => act(b, async () => { await call('saveModule', { chatId: c.id, id, patch }); setGuard(null); $('savebar').hidden = true; await render(true); }, T('saved'));
  const set = (k, v) => { cfg[k] = v; if (JSON.stringify(v) === JSON.stringify(m.cfg[k])) delete patch[k]; else patch[k] = v; if (scale) scale.replaceChildren(riskScale(cfg)); dirty(); };
  const control = (f) => {
    const label = T(f.label ?? `f.${id}.${f.key}`); const v = cfg[f.key];
    if (f.type === 'bool') return switchRow(label, v, (x) => { set(f.key, x); return true; });
    if (f.type === 'select') return selectRow(label, v, f.options.map((o) => [o, T(`o.${o}`)]), (x) => set(f.key, x));
    if (f.type === 'int') return h('label', { class: 'row' }, body(main(label), h('span', { class: 'ctl' }, h('input', { class: 'num', type: 'number', inputmode: 'numeric', min: f.min, max: f.max, value: v, oninput: (e) => { const n = Number(e.target.value); if (e.target.value !== '' && Number.isInteger(n)) set(f.key, n); } }), f.unit ? h('span', { class: 'hint unit' }, T(`u.${f.unit}`)) : null)));
    if (f.type === 'multi') return h('div', { class: 'field' }, h('span', {}, label), h('div', { class: 'chips wrap' }, f.options.map((o) => { const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(v.includes(o)) }, T(`ct.${o}`)); b.onclick = () => { const cur = new Set(cfg[f.key]); if (cur.has(o)) cur.delete(o); else cur.add(o); b.setAttribute('aria-pressed', String(cur.has(o))); set(f.key, f.options.filter((q) => cur.has(q))); }; return b; })));
    if (f.type === 'media') return row({ title: label, sub: T('w.media_hint'), end: v ? h('button', { class: 'link', type: 'button', onclick: () => { set(f.key, null); toast(T('b.delete')); } }, T('b.delete')) : '—', chevron: false });
    return field(label, h('textarea', { value: v, maxlength: f.max, placeholder: f.type === 'text' ? T('default') : 'Wardora | https://example.uz', oninput: (e) => set(f.key, e.target.value) }), f.type === 'buttons' ? T('ask.buttons').split('\n')[0] : id === 'welcome' ? `${T('w.html_hint')} ${T('ask.vars')}` : T('w.html_hint'));
  };
  const plain = d.fields.filter((f) => !f.group); const grouped = (g) => d.fields.filter((f) => f.group === g); const hard = typeof m.blocker === 'string';
  const thresholds = id === 'moderation' ? ['t_log', 't_delete', 't_restrict'] : [];
  const send = (kind) => (b) => act(b, () => call('saveModule', { chatId: c.id, id, preview: kind }), T('w.preview_sent'));
  return [header(T(`m.${id}`), c.title, d.core || hard ? null : toggle(m.on, (v) => toggleModule(id, v), { label: T('w.enabled') })), h('p', { class: 'lead' }, T(`d.${id}`)), m.blocker ? note(reason(m.blocker)) : null,
    scale, thresholds.length ? h('div', { class: 'card', style: 'margin-top:12px' }, d.fields.filter((f) => thresholds.includes(f.key)).map(control)) : null,
    grouped('allow').length ? section(T('w.allowed'), grouped('allow').map(control)) : null, section(T('w.settings'), plain.filter((f) => !thresholds.includes(f.key)).map(control)),
    grouped('weights').length ? [section(T('w.weights'), grouped('weights').map(control)), h('p', { class: 'hint', style: 'margin:8px 4px' }, T('w.weights_d'))] : null,
    h('div', { class: 'btns' }, id === 'welcome' ? [button(T('b.preview'), send('welcome'), 'alt'), button(T('w.farewell_preview'), send('farewell'), 'alt')] : null, ['antispam', 'antiads'].includes(id) ? button(T('b.lists'), () => go('lists'), 'alt') : null,
      button(T('w.reset_module'), async (b) => { if (await confirm(`${T('w.reset_module')}: ${T(`m.${id}`)}?`)) await act(b, async () => { setGuard(null); await call('saveModule', { chatId: c.id, id, reset: true }); $('savebar').hidden = true; await render(true); }, T('saved')); }, 'danger'))];
}

async function lists({ kind = 'trusted_user' }) {
  const chatId = S.community.community.id; const { items } = await call('lists', { chatId, kind }); const users = ['trusted_user', 'blocked_user', 'ad_permit'].includes(kind);
  const input = h('textarea', { style: 'min-height:64px', 'aria-label': T('b.add') }); const hours = kind === 'ad_permit' ? h('input', { type: 'number', min: 1, max: 8760, inputmode: 'numeric' }) : null;
  return [header(T('b.lists'), place()), chips(S.boot.lists.map((k) => [k, T(`lk.${k}`)]), kind, (k) => { current().params = { kind: k }; render(true); }),
    h('div', { class: 'card' }, field(T(`lh.${kind}`), input, T('ask.list')), hours ? field(T('w.hours_label'), hours) : null, h('div', { class: 'pad' }, button(T('b.add'), (b) => act(b, async () => { await call('lists', { chatId, kind, action: 'add', value: input.value, hours: hours?.value ? Number(hours.value) : undefined }); await reload(); }, T('saved')), 'wide'))),
    items.length ? section(T(`lk.${kind}`), items.map((x) => h('div', { class: 'row' }, body(main(users && x.first_name ? x.first_name : x.value, users && x.first_name ? x.value : null), x.expires_at ? h('span', { class: 'end' }, `${T('w.until')} ${new Date(x.expires_at * 1000).toLocaleDateString()}`) : null),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': `${T('b.delete')} ${x.value}`, onclick: (e) => act(e.currentTarget, async () => { await call('lists', { chatId, kind, action: 'remove', value: x.value }); await reload(); }) }, '✕')))) : empty()];
}

async function general() {
  const { community: c, admins, role } = await load(S.community.community.id); const act1 = (action, value) => async () => { try { await call('community', { chatId: c.id, action, value }); toast(T('saved')); await reload(); } catch (e) { toast(e.message, true); await reload(); } };
  const langs = Object.entries(S.boot.languages); const run = (action, value) => act1(action, value)(); const group = c.type !== 'channel'; const mine = S.boot.communities.filter((x) => x.chat_id !== c.id && x.status === 'active');
  const clean = () => sheet(T('w.clean'), (close) => [h('p', { class: 'hint' }, T('w.clean_d')), h('div', { class: 'btns' }, ['link', 'media', 'sticker', 'forward'].map((f) => button(T(`w.clean_${f}`), async (b) => { const r = await act(b, () => call('community', { chatId: c.id, action: 'clean', filter: f, limit: 500 })); if (r) { close(); toast(T('w.cleaned', { n: r.result ?? 0 })); } }, 'alt')))]);
  const danger = async (what) => { if (!(await confirm(T(`confirm.${what}`, { chat: c.title })))) return; try { const r = await call('community', { chatId: c.id, action: what }); toast(T('done')); if (r.erased) { S.boot = await call('bootstrap'); await go('communities', {}, { reset: true }); } else await reload(); } catch (e) { toast(e.message, true); } };
  return [header(T('w.general'), c.title),
    group ? section(T('b.profile'), S.boot.profiles.map((p) => row({ title: T(`prof.${p}`), sub: T(`prof.${p}.d`), end: c.profile === p ? '✓' : '', chevron: false, onclick: () => run('profile', p) }))) : null,
    section(T('w.settings'), selectRow(T('w.lang_group'), c.lang, langs, (v) => run('lang', v)), selectRow(T('w.lang_notify'), c.notifyLang, langs, (v) => run('notifyLang', v)), selectRow(T('w.tz'), c.tz, S.boot.timezones.map((z) => [z, z]), (v) => run('tz', v)), role === 'owner' ? selectRow(T('b.log'), c.logChatId ?? 0, [[0, T('w.none')], ...mine.map((x) => [x.chat_id, x.title]), ...(c.logChatId && !mine.some((x) => x.chat_id === c.logChatId) ? [[c.logChatId, String(c.logChatId)]] : [])], (v) => run('log', Number(v))) : null, row({ title: T('w.plan'), sub: T('w.plan_d'), end: c.plan, chevron: false })),
    section(T('w.quick'), row({ icon: '🔄', title: T('b.refresh'), onclick: act1('refresh') }), group ? row({ icon: c.locked ? '🔓' : '🔒', title: T(c.locked ? 'w.unlock' : 'w.lock'), onclick: async () => { if (await confirm(`${T(c.locked ? 'w.unlock' : 'w.lock')}?`, { danger: !c.locked })) run(c.locked ? 'unlock' : 'lock'); } }) : null, group ? row({ icon: '🧹', title: T('w.clean'), onclick: clean }) : null, row({ icon: '📊', title: T('m.analytics'), sub: T('d.analytics'), onclick: () => go('module', { id: 'analytics' }) }), row({ icon: '🧾', title: T('m.audit'), onclick: () => go('module', { id: 'audit' }) })),
    role === 'owner' ? [section(T('b.roles'), admins.map((a) => h('div', { class: 'row' }, body(main(a.first_name || String(a.user_id), a.username ? `@${a.username}` : String(a.user_id)), a.tg_status === 'creator' ? h('span', { class: 'end' }, T('role.owner')) : select(a.role ?? 'admin', [['admin', T('role.admin')], ['moderator', T('role.moderator')]], (v) => act(null, async () => { await call('community', { chatId: c.id, action: 'role', userId: a.user_id, value: v }); }, T('saved')), T('b.roles')))))), h('p', { class: 'hint', style: 'margin:8px 4px' }, T('roles.hint')), section(T('b.danger'), row({ title: T('b.reset'), onclick: () => danger('reset') }), h('button', { class: 'row', type: 'button', style: 'color:var(--danger)', onclick: () => danger('erase') }, T('b.erase')))] : null];
}
export const communityViews = { community, security, module: moduleView, lists, general };
