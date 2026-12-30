// Время и часовые пояса. Наличие Intl в среде документацией не гарантировано,
// поэтому используются фиксированные смещения (минуты) и в список включены только
// пояса, где нет перехода на летнее время.
export const now = () => Math.floor(Date.now() / 1000);

export const TIMEZONES = {
  'Asia/Tashkent': 300, 'Asia/Samarkand': 300, 'Asia/Almaty': 300, 'Asia/Bishkek': 360,
  'Asia/Dushanbe': 300, 'Asia/Ashgabat': 300, 'Asia/Dubai': 240, 'Asia/Tbilisi': 240,
  'Asia/Yerevan': 240, 'Asia/Baku': 240, 'Europe/Moscow': 180, 'Europe/Istanbul': 180,
  'Europe/Minsk': 180, 'Asia/Yekaterinburg': 300, 'Asia/Novosibirsk': 420,
  'Asia/Seoul': 540, 'Asia/Shanghai': 480, UTC: 0,
};
export const isTimezone = (tz) => Object.prototype.hasOwnProperty.call(TIMEZONES, tz);
const offset = (tz) => (TIMEZONES[tz] ?? 300) * 60;
const pad = (n) => String(n).padStart(2, '0');

/** Разложение unix-времени по местным полям. weekday: 0 = понедельник. */
export function local(ts, tz) {
  const d = new Date((ts + offset(tz)) * 1000);
  return {
    y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(),
    h: d.getUTCHours(), i: d.getUTCMinutes(), weekday: (d.getUTCDay() + 6) % 7,
  };
}
export const day = (ts, tz) => { const p = local(ts, tz); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; };
export const fmt = (ts, tz) => { const p = local(ts, tz); return `${pad(p.d)}.${pad(p.m)}.${p.y} ${pad(p.h)}:${pad(p.i)}`; };
export const toUnix = (y, m, d, h, i, tz) => Math.floor(Date.UTC(y, m - 1, d, h, i) / 1000) - offset(tz);

/** Сдвиг даты YYYY-MM-DD на n дней. */
export function shiftDay(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && shiftDay(s, 0) === s;

/** «25.12.2026 18:30», «2026-12-25T18:30» или «18:30» (ближайшее) → unix или null. */
export function parseDateTime(input, tz, base = now()) {
  const s = String(input ?? '').trim();
  let y, m, d, h, i; let r;
  if ((r = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})$/))) [, d, m, y, h, i] = r.map(Number);
  else if ((r = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/))) [, y, m, d, h, i] = r.map(Number);
  else if ((r = s.match(/^(\d{1,2}):(\d{2})$/))) {
    [, h, i] = r.map(Number);
    if (h > 23 || i > 59) return null;
    const p = local(base, tz); const ts = toUnix(p.y, p.m, p.d, h, i, tz);
    return ts > base ? ts : ts + 86400;
  } else return null;
  if (h > 23 || i > 59) return null;
  const ts = toUnix(y, m, d, h, i, tz); const p = local(ts, tz);
  return p.d === d && p.m === m && p.y === y ? ts : null; // отсекает 31.02
}

/** «10m», «2h», «1d», «1w» → секунды; null, если это не длительность. */
export function parseDuration(s) {
  const r = String(s ?? '').match(/^(\d{1,5})\s*(m|h|d|w|м|ч|д|н)$/i);
  if (!r) return null;
  const unit = { m: 60, м: 60, h: 3600, ч: 3600, d: 86400, д: 86400, w: 604800, н: 604800 }[r[2].toLowerCase()];
  const sec = Number(r[1]) * unit;
  return sec >= 60 && sec <= 366 * 86400 ? sec : null;
}
export function humanDuration(sec, u) {
  if (!sec) return u.forever;
  if (sec % 86400 === 0) return `${sec / 86400} ${u.d}`;
  if (sec % 3600 === 0) return `${sec / 3600} ${u.h}`;
  return sec < 60 ? `${sec} ${u.s}` : `${Math.round(sec / 60)} ${u.m}`;
}

/** Следующий запуск повторяющейся публикации строго после after. */
export function nextRun(runAt, repeat, tz, after = now()) {
  if (repeat === 'none') return null;
  if (repeat === 'monthly') {
    const p = local(runAt, tz);
    for (let k = 1; k < 1200; k++) {
      const m0 = p.m - 1 + k; const y = p.y + Math.floor(m0 / 12); const m = (m0 % 12) + 1;
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const ts = toUnix(y, m, Math.min(p.d, last), p.h, p.i, tz);
      if (ts > after) return ts;
    }
    return null;
  }
  const step = repeat === 'weekly' ? 604800 : 86400;
  return runAt + step * Math.max(1, Math.floor((after - runAt) / step) + 1);
}
