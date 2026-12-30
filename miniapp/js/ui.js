// Компоненты интерфейса.
import { h, svg, T, num } from './core.js';

/** Слово длиннее 18 знаков (домен, ник) можно рвать в любом месте, обычные слова нельзя. */
export const txt = (cls, text, tagName = 'span') => h(tagName, { class: `${cls}${/\S{19,}/.test(typeof text === 'string' ? text : '') ? ' long' : ''}` }, text);
export const main = (title, sub) => h('span', { class: 'main' }, txt('title', title), sub ? txt('sub', sub) : null);
/** Подпись и значение: значение переходит на новую строку, если рядом не помещается. */
export const body = (label, ...ends) => h('span', { class: 'body' }, label, ends);

export const header = (title, sub, end) => h('div', { class: 'head' }, h('div', {}, txt('', title, 'h1'), sub ? h('p', { class: 'hint' }, sub) : null), end);
export const section = (title, ...rows) => { const list = rows.flat(Infinity).filter(Boolean); return list.length ? [title ? h('h2', {}, title) : null, h('div', { class: 'card' }, list)] : null; };
export const empty = (text = T('empty'), action = null) => h('div', { class: 'card empty' }, h('p', {}, text), action);
export const tag = (text, kind = '') => h('span', { class: `tag ${kind}` }, text);
export const note = (text, kind = '', onclick = null) => h(onclick ? 'button' : 'div', { class: `note ${kind}`, type: onclick ? 'button' : undefined, onclick }, h('span', {}, text), onclick ? h('span', { class: 'chev', 'aria-hidden': 'true' }) : null);
/** Плитки быстрых действий: [значок, подпись, действие, счётчик]. */
export const actions = (items) => { const list = items.filter(Boolean); return list.length ? h('div', { class: 'acts' }, list.map(([icon, label, onclick, badge]) => h('button', { class: 'act', type: 'button', onclick }, h('i', { 'aria-hidden': 'true' }, icon), h('span', {}, label), badge ? h('b', {}, badge) : null))) : null; };
export const button = (text, onclick, cls = '') => h('button', { class: `btn ${cls}`, type: 'button', onclick: (e) => onclick(e.currentTarget) }, text);
export function row({ title, sub, icon, mark, end, onclick, chevron = !!onclick }) {
  return h(onclick ? 'button' : 'div', { class: 'row', type: onclick ? 'button' : undefined, onclick }, icon ? h('span', { class: 'ico', 'aria-hidden': 'true' }, icon) : null, mark ? h('span', { class: 'mark', 'aria-hidden': 'true' }, mark) : null,
    body(main(title, sub), end !== undefined && end !== null && end !== '' ? h('span', { class: 'end' }, end) : null), chevron ? h('span', { class: 'chev', 'aria-hidden': 'true' }) : null);
}
/** Переключатель. onchange может вернуть false — тогда значение откатывается. */
export function toggle(value, onchange, { label, disabled = false } = {}) {
  const b = h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': String(!!value), 'aria-label': label, disabled });
  b.addEventListener('click', async () => { const next = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(next)); b.disabled = true; if ((await onchange(next)) === false) b.setAttribute('aria-checked', String(!next)); b.disabled = false; });
  return b;
}
export const switchRow = (title, value, onchange, extra = {}) => h('div', { class: 'row' }, extra.icon ? h('span', { class: 'ico' }, extra.icon) : null, main(title, extra.sub), toggle(value, onchange, { label: title, disabled: extra.disabled }));
export const select = (value, options, onchange, label) => { const e = h('select', { 'aria-label': label, onchange: () => onchange(e.value) }, options.map(([v, t]) => h('option', { value: v }, t))); e.value = String(value); return e; };
export const selectRow = (title, value, options, onchange) => h('div', { class: 'row' }, body(main(title), select(value, options, onchange, title)));
export const field = (label, control, hint) => h('label', { class: 'field' }, h('span', {}, label), control, hint ? h('span', { class: 'hint', style: 'margin:6px 0 0' }, hint) : null);
/** Больше пяти вариантов в узком окне показываются выпадающим списком (см. .pick в стилях). */
export const chips = (items, value, onpick, wrap = false) => [!wrap && items.length > 5 ? h('div', { class: 'pick' }, select(value, items, onpick, items.find(([v]) => v === value)?.[1])) : null, h('div', { class: `chips${wrap ? ' wrap' : items.length > 5 ? ' many' : ''}` }, items.map(([v, t]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(v === value), onclick: () => onpick(v) }, t)))];
export function tile(label, value, prev) {
  const na = value === null || value === undefined; let d = null;
  if (!na && prev !== undefined && prev !== null && prev !== value) d = h('span', { class: 'delta' }, ` ${value > prev ? '▲' : '▼'} ${num(Math.abs(value - prev))}`);
  return h('div', { class: 'tile' }, h('b', { class: na ? 'na' : '' }, na ? T('na') : num(value)), h('span', {}, label), d);
}

// ── Графики (SVG, без библиотек) ─────────────────────────────────────────────
const nice = (m) => { if (m <= 4) return 4; const p = 10 ** Math.floor(Math.log10(m)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= m && Number.isInteger(k / 2)) ?? 10 * p; };
/** Столбцы: series = [{ key, color, label }], data = [{ label, full, partial, [key] }]. */
export function bars(data, series, { height = 170, every = 0 } = {}) {
  const info = h('div', { class: 'readout' }); const show = (d) => { info.textContent = d ? `${d.full ?? d.label}: ${series.map((s) => `${series.length > 1 ? `${s.label} ` : ''}${num(d[s.key])}`).join(' · ')}` : ''; };
  // Рисуем по фактической ширине и перерисовываем при её изменении: подписи остаются 11px.
  const box = h('div', { style: `min-height:${height}px` }); let last = 0;
  new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w > 60 && w !== last) { last = w; box.replaceChildren(draw(w)); } }).observe(box);
  const draw = (W) => {
    const L = 30, B = 20, T0 = 8; const step = Math.max(every, Math.ceil(data.length / Math.max(2, Math.floor((W - L) / 42)))); const max = nice(Math.max(0, ...data.flatMap((d) => series.map((s) => d[s.key])))); const w = (W - L) / data.length; const y = (v) => T0 + (height - T0 - B) * (1 - v / max);
    const g = svg('svg', { class: 'chart', viewBox: `0 0 ${W} ${height}`, role: 'img', 'aria-label': `${series.map((s) => s.label).join(', ')}: ${data.map((d) => `${d.full ?? d.label} ${series.map((s) => d[s.key]).join('/')}`).join('; ')}` });
    for (const v of [0, max / 2, max]) g.append(svg('line', { class: 'g', x1: L, x2: W, y1: y(v), y2: y(v) }), svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, num(v)));
    data.forEach((d, i) => {
      const x = L + i * w; const bw = Math.min(26, (w * 0.72) / series.length); const start = x + (w - bw * series.length) / 2;
      series.forEach((s, k) => { const v = d[s.key]; if (v > 0) g.append(svg('rect', { x: start + k * bw, y: y(v), width: Math.max(1, bw - (series.length > 1 ? 1.5 : 0)), height: Math.max(1.5, y(0) - y(v)), rx: Math.min(3, bw / 3), fill: s.color, opacity: d.partial ? 0.5 : 1 })); });
      if (i % step === 0) g.append(svg('text', { x: x + w / 2, y: height - 4, 'text-anchor': 'middle' }, d.label));
      g.append(svg('rect', { class: 'bar', x, y: 0, width: w, height: height - B, fill: 'transparent', onpointerenter: () => show(d), onpointerdown: () => show(d) }));
    });
    return g;
  };
  return h('div', {}, box, series.length > 1 ? h('div', { class: 'legend' }, series.map((s) => h('span', {}, h('i', { style: `background:${s.color}` }), s.label))) : null, info);
}
export const chartCard = (title, body) => [h('h2', {}, title), h('div', { class: 'card pad' }, body)];

/** Шкала риска 0–100 с тремя порогами. */
export function riskScale({ t_log: a, t_delete: b, t_restrict: c }) {
  if (!(a <= b && b <= c)) return note(T('e.bad_thresholds'), 'bad');
  const zone = (cls, from, to, text) => h('div', { class: cls, style: `width:${Math.max(0, to - from)}%`, title: text }, to - from > 14 ? text : '');
  return h('div', { class: 'card pad' }, h('div', { class: 'scale' }, zone('z0', 0, a, '✓'), zone('z1', a, b, '👁'), zone('z2', b, c, '🗑'), zone('z3', c, 100, '⛔')),
    h('div', { class: 'ticks' }, [0, a, b, c, 100].map((v, i, l) => (i && i < 4 && (l[i + 1] - v < 5 || v < 4) ? h('span', { style: `left:${v}%`, hidden: true }) : h('span', { style: `left:${v}%` }, v)))));
}
