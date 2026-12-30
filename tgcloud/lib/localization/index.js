import uz from './uz.js';
import ru from './ru.js';
import en from './en.js';
import { esc, stripTags } from '../utilities/text.js';

export const DICTS = { uz, ru, en };
export const LANG_NAMES = { uz: "O‘zbekcha", ru: 'Русский', en: 'English' };
const raw = (lang, key) => (DICTS[lang] ?? uz)[key] ?? uz[key] ?? key;

/** Перевод для сообщений HTML. Значения экранируются; { html } вставляется как есть. */
export const t = (lang, key, vars = {}) => raw(lang, key).replace(/\{(\w+)\}/g, (m, k) => {
  if (!(k in vars)) return m;
  const v = vars[k];
  return v && typeof v === 'object' ? v.html : esc(v);
});
/** Перевод без разметки: всплывающие ответы и Mini App. */
export const plain = (lang, key, vars = {}) => {
  const out = { ...vars };
  if (vars.right) out.right = raw(lang, `right.${vars.right}`);
  return stripTags(raw(lang, key)).replace(/\{(\w+)\}/g, (m, k) => (k in out ? String(out[k]?.html ?? out[k]) : m));
};
export const has = (key) => key in uz;
export const units = (lang) => ({ s: raw(lang, 'u.s'), m: raw(lang, 'u.m'), h: raw(lang, 'u.h'), d: raw(lang, 'u.d'), forever: raw(lang, 'u.forever') });
