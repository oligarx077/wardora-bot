// Ядро панели: вызовы endpoints, тексты, DOM без HTML-строк, навигация.
export const tg = window.Telegram?.WebApp;
export const S = { boot: null, community: null };

export const call = (name, input = {}) => new Promise((resolve, reject) => {
  if (!tg?.Serverless) return reject(new Error('Serverless'));
  return tg.Serverless.call(name, input, (err, res) => (err ? reject(Object.assign(new Error(err.message || err.type), { code: err.parameters?.code, type: err.type })) : resolve(res)));
});
export const T = (key, vars = {}) => (S.boot?.dict[key] ?? key).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

/** h('div', { class, onclick }, …дети). Строки попадают в textContent: XSS невозможен. */
export function h(tag, props = {}, ...children) {
  const e = document.createElement(tag); fill(e, props, children); return e;
}
export function svg(tag, props = {}, ...children) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag); fill(e, props, children); return e;
}
function fill(e, props, children) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'hidden') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) e.append(c);
}
export const $ = (id) => document.getElementById(id);

// ── Форматы ──────────────────────────────────────────────────────────────────
const OFFSET = { 'Asia/Bishkek': 360, 'Asia/Dubai': 240, 'Asia/Tbilisi': 240, 'Asia/Yerevan': 240, 'Asia/Baku': 240, 'Europe/Moscow': 180, 'Europe/Istanbul': 180, 'Europe/Minsk': 180, 'Asia/Novosibirsk': 420, 'Asia/Seoul': 540, 'Asia/Shanghai': 480, UTC: 0 };
export const zoned = (ts, tz) => new Date((ts + (OFFSET[tz] ?? 300) * 60) * 1000).toISOString();
export const date = (ts, tz = S.community?.community?.tz) => { if (!ts) return '—'; const s = zoned(ts, tz); return `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)} ${s.slice(11, 16)}`; };
export const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
export const bytes = (n) => (n ? (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`) : '');
export const who = (r) => r.first_name || r.username || String(r.user_id ?? '');

// ── Обратная связь ───────────────────────────────────────────────────────────
let timer;
export function toast(text, bad = false) {
  const e = $('toast'); e.textContent = text; e.className = `toast${bad ? ' bad' : ''}`; e.hidden = false;
  try { tg?.HapticFeedback?.notificationOccurred(bad ? 'error' : 'success'); } catch { /* старый клиент */ }
  clearTimeout(timer); timer = setTimeout(() => { e.hidden = true; }, bad ? 5000 : 2500);
}
/** Действие кнопки: блокирует повторное нажатие и показывает ошибку. */
export async function act(button, fn, done) {
  if (button?.disabled) return undefined;
  if (button) button.disabled = true;
  try { const r = await fn(); if (done) toast(done); return r; } catch (e) { toast(e.message, true); return undefined; } finally { if (button) button.disabled = false; }
}
export function sheet(title, content) {
  const d = h('dialog', {}, h('div', { class: 'sheet' }, h('h3', {}, title))); const close = () => d.close();
  d.firstChild.append(...[content(close)].flat(Infinity).filter(Boolean)); d.addEventListener('close', () => d.remove()); d.addEventListener('click', (e) => { if (e.target === d) close(); });
  document.body.append(d); d.showModal(); return d;
}
export const confirm = (text, { danger = true, yes = T('b.yes') } = {}) => new Promise((resolve) => {
  let ok = false; const d = sheet(text, (close) => h('div', { class: 'btns' }, h('button', { class: 'btn alt', onclick: close }, T('b.cancel')), h('button', { class: `btn${danger ? ' danger' : ''}`, onclick: () => { ok = true; close(); } }, yes)));
  d.addEventListener('close', () => resolve(ok));
});

// ── Навигация: стек экранов, кнопка «Назад» Telegram ─────────────────────────
const views = {}; const stack = []; let token = 0; let guard = null;
export const register = (map) => Object.assign(views, map);
export const current = () => stack[stack.length - 1];
/** Вкладка, из которой открыт текущий экран: остаётся подсвеченной в глубине. */
export const rootTab = () => stack[0]?.name;
export const setGuard = (fn) => { guard = fn; };
const leave = async () => { if (guard && !(await guard())) return false; guard = null; $('savebar').hidden = true; return true; };
export async function go(name, params = {}, { reset = false } = {}) { if (!(await leave())) return; if (current()) current().scroll = window.scrollY; if (reset) stack.length = 0; stack.push({ name, params, scroll: 0 }); await render(); }
export async function back() { const open = document.querySelector('dialog[open]'); if (open) { open.close(); return; } if (stack.length < 2) { tg?.close?.(); return; } if (!(await leave())) return; stack.pop(); await render(); }
export const reload = () => render(true);
/** Экраны-обзоры на широком окне занимают больше места, формы остаются узкими. */
const WIDE = new Set(['home', 'communities', 'community', 'members', 'analytics', 'platform', 'tools']);

export async function render(keep = false) {
  const my = ++token; const { name, params, scroll } = current(); const root = $('view'); const y = window.scrollY;
  if (stack.length > 1) tg?.BackButton?.show(); else tg?.BackButton?.hide();
  const nav = !tg?.isVersionAtLeast?.('6.1') && stack.length > 1 ? h('button', { class: 'back', onclick: back }, T('b.back')) : null;
  if (!keep) { root.replaceChildren(...[nav, skeleton()].filter(Boolean)); window.scrollTo(0, 0); }
  root.toggleAttribute('data-wide', WIDE.has(name)); document.dispatchEvent(new CustomEvent('screen', { detail: { name, depth: stack.length } }));
  try {
    const out = await views[name](params); if (my !== token) return;
    root.replaceChildren(...[nav, out].flat(Infinity).filter(Boolean)); window.scrollTo(0, keep ? y : scroll); if (!keep) root.focus({ preventScroll: true });
  } catch (e) {
    if (my !== token) return; console.error(e);
    root.replaceChildren(...[nav, h('div', { class: 'card empty' }, h('p', {}, T('w.error')), h('p', { class: 'hint' }, e.message), h('button', { class: 'btn', onclick: () => render() }, T('w.retry')))].filter(Boolean));
  }
}
export const skeleton = () => h('div', { 'aria-hidden': 'true' }, h('div', { class: 'sk', style: 'height:28px;width:52%;margin:4px 0 18px' }), h('div', { class: 'tiles four' }, [1, 2, 3, 4].map(() => h('div', { class: 'sk', style: 'height:74px' }))), [1, 2, 3, 4, 5].map(() => h('div', { class: 'sk', style: 'height:52px;margin-top:10px' })));
