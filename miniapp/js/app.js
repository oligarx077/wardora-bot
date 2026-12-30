// Точка входа: тема, безопасные области, вкладки, первый экран.
import { S, T, tg, h, svg, $, call, register, go, back, current, reload, rootTab } from './core.js';
import { header, row, tag, button, empty, section, actions } from './ui.js';
import { communityViews } from './community.js';
import { peopleViews } from './people.js';
import { contentViews, openBot, create } from './content.js';

const ADMIN = { group: '?startgroup=connect&admin=change_info+delete_messages+restrict_members+invite_users+pin_messages+manage_topics', channel: '?startchannel&admin=post_messages+edit_messages+delete_messages+invite_users+restrict_members' };
const KIND = { active: 'ok', no_rights: 'warn', left: '', suspended: 'bad' };
const list = () => S.boot.communities.map((c) => row({ mark: (c.title ?? '?').trim().slice(0, 1).toUpperCase(), title: c.title ?? String(c.chat_id), sub: `${T(`type.${c.type}`)} · ${T(`role.${c.tg_status === 'creator' ? 'owner' : c.role ?? 'admin'}`)}`, end: tag(T(`cs.${c.status}`), KIND[c.status]), onclick: () => go('community', { id: c.chat_id }) }));
/** Полный экран: Telegram Desktop открывает панель в узком окне, а здесь она получает всю ширину. */
const FULL = 'M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5'; const SMALL = 'M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5';
const canFull = () => ['tdesktop', 'macos', 'weba', 'webk'].includes(tg?.platform) && tg.isVersionAtLeast('8.0') && typeof tg.requestFullscreen === 'function';
const fullButton = (cls, label) => (canFull() ? h('button', { class: `${cls} screen`, type: 'button', title: T(tg.isFullscreen ? 'w.shrink' : 'w.expand'), 'aria-label': T(tg.isFullscreen ? 'w.shrink' : 'w.expand'), onclick: () => (tg.isFullscreen ? tg.exitFullscreen() : tg.requestFullscreen()) }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: tg.isFullscreen ? SMALL : FULL })), label ? h('span', {}, T(tg.isFullscreen ? 'w.shrink' : 'w.expand')) : null) : null);
const refresh = async () => { S.boot = await call('bootstrap'); };

register({
  ...communityViews, ...peopleViews, ...contentViews,
  async home() {
    await refresh(); const b = S.boot;
    const few = list(); const quick = actions([['✍️', T('b.new_post'), (e) => create(e.currentTarget)], ['➕', T('w.connect'), () => go('connect')], ['🗓', T('b.posts'), () => go('posts')], ['❓', T('cmd.help'), () => go('help')]]);
    return [header(b.user.firstName || 'Wardora', few.length ? null : T('bot.short'), fullButton('icon-btn')), few.length ? [h('div', { class: 'card grid' }, few.slice(0, 6)), few.length > 6 ? h('div', { class: 'btns' }, button(`${T('w.all')} (${few.length})`, () => go('communities', {}, { reset: true }), 'alt')) : null, h('h2', {}, T('w.quick')), quick] : empty(T('my.empty'), button(T('w.connect'), () => go('connect')))];
  },
  async communities() { await refresh(); return [header(T('w.communities'), null, button(T('b.add'), () => go('connect'))), S.boot.communities.length ? h('div', { class: 'card grid' }, list()) : empty(T('my.empty'))]; },
  connect: async () => [header(T('w.connect')), h('div', { class: 'card' }, h('ol', { class: 'steps' }, [1, 2, 3].map((n) => h('li', {}, T(`w.connect_${n}`))))), h('div', { class: 'btns' }, button(T('b.choose_group'), () => openBot(ADMIN.group)), button(T('b.choose_channel'), () => openBot(ADMIN.channel))), h('div', { class: 'btns' }, button(T('w.refresh'), () => go('communities', {}, { reset: true }), 'alt'))],
});

const ICONS = { home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z', communities: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5c2.2.8 3.5 2.7 3.5 5.500', tools: 'M4 6h16M4 12h16M4 18h16M9 4v4M15 10v4M8 16v4', profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c.6-4 3.7-6 7.5-6s6.9 2 7.5 6' };
function tabs() {
  const n = $('tabs'); const root = ['home', 'communities', 'tools', 'profile'];
  n.hidden = false; n.replaceChildren(h('div', { class: 'brand' }, h('img', { src: '/img/icon.svg', alt: '' }), 'Wardora'), ...root.map((k) => h('button', { type: 'button', 'aria-current': k === rootTab() ? 'page' : undefined, onclick: () => go(k, {}, { reset: true }) }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: ICONS[k] })), h('span', {}, T(`w.${k}`)))), ...[fullButton('', true)].filter(Boolean));
}
document.addEventListener('screen', tabs);

const theme = () => { document.documentElement.dataset.theme = tg?.colorScheme === 'dark' ? 'dark' : 'light'; };
/** До загрузки словаря язык берётся из Telegram. */
const early = { uz: ['Panel faqat Telegram ichida ochiladi', 'Yuklab bo‘lmadi', 'Qayta urinish'], ru: ['Панель открывается только в Telegram', 'Не удалось загрузить', 'Повторить'], en: ['The panel opens only inside Telegram', 'Could not load', 'Retry'] };
async function start() {
  const words = early[tg?.initDataUnsafe?.user?.language_code] ?? early.uz; theme();
  if (!tg?.initData) { $('view').replaceChildren(h('div', { class: 'card empty' }, words[0])); return; }
  tg.ready(); tg.expand(); tg.onEvent('themeChanged', theme); tg.onEvent('fullscreenChanged', () => { if (S.boot) { tabs(); if (current()?.name === 'home') reload(); } }); tg.BackButton?.onClick(back);
  try { tg.setHeaderColor('secondary_bg_color'); tg.setBackgroundColor('secondary_bg_color'); } catch { /* старый клиент */ }
  try { await refresh(); document.documentElement.lang = S.boot.lang; await go('home'); } catch (e) {
    $('view').replaceChildren(h('div', { class: 'card empty' }, h('p', {}, words[1]), h('p', { class: 'hint' }, e.message), h('button', { class: 'btn', onclick: start }, words[2])));
  }
}
start();
