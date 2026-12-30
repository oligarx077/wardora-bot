// Оценка риска 0–100. Чистые функции: вход → список сработавших признаков.
import { skeleton, matchPhrase, mixedWords, countInvisible, noisy } from './normalize.js';
import { VOCAB, SHORTENERS, REFERRAL } from './vocabulary.js';


const any = (skel, words) => { for (const w of words) if (matchPhrase(skel, w)) return w; return null; };
export const domainIn = (set, host) => {
  const parts = host.split('.');
  for (let i = 0; i < parts.length - 1; i++) if (set.has(parts.slice(i).join('.'))) return true;
  return false;
};
/** Свой или разрешённый адрес Telegram. */
const known = (name, env) => !!name && (env.ownNames.has(name) || env.lists.allow_channel.has(`@${name}`));

/** env: { lists, ownNames:Set, newcomer, counters:{dup,mass,media} } */
export function spamSignals(a, cfg, env) {
  const s = []; const add = (rule, w, detail = null) => { if (w > 0) s.push({ mod: 'antispam', rule, w, detail }); };
  const links = a.links.filter((l) => l.tg || !domainIn(env.lists.allow_domain, l.host));
  const blocked = a.links.find((l) => domainIn(env.lists.block_domain, l.host));
  if (blocked) add('blocked_domain', cfg.w_blocked_domain, blocked.host);
  if (links.some((l) => l.hidden)) add('hidden_link', cfg.w_hidden_link);
  if (links.some((l) => l.tg?.kind === 'invite')) add('invite', cfg.w_invite);
  if (links.some((l) => SHORTENERS.has(l.host))) add('shortener', cfg.w_shortener);
  if (a.mentions.length > cfg.max_mentions) add('mentions', cfg.w_mentions, String(a.mentions.length));
  if (countInvisible(a.text) > 2) add('invisible', cfg.w_invisible);
  if (mixedWords(a.text) > 0) add('homoglyph', cfg.w_homoglyph);
  if (noisy(a.text)) add('symbols', cfg.w_symbols);
  const word = a.text ? any(skeleton(a.text), env.lists.keyword) : null;
  if (word) add('keyword', cfg.w_keyword, word);
  if (env.counters.dup >= cfg.dup_count) add('dup', cfg.w_dup, String(env.counters.dup));
  if (env.counters.mass >= cfg.mass_users) add('mass', cfg.w_mass, String(env.counters.mass));
  if (env.counters.media >= cfg.dup_count) add('media', cfg.w_media, String(env.counters.media));
  if (env.newcomer && (links.length || a.forwarded)) add('newcomer', cfg.w_newcomer);
  return s;
}

export function adSignals(a, m, cfg, env) {
  const s = []; const add = (rule, w, detail = null) => { if (w > 0) s.push({ mod: 'antiads', rule, w, detail }); };
  const chan = (c) => c && (env.lists.allow_channel.has(String(c.id)) || env.lists.allow_channel.has(`@${(c.username ?? '').toLowerCase()}`) || env.ownNames.has((c.username ?? '').toLowerCase()) || env.ownIds.has(c.id));
  if (a.forwardChannel && !cfg.allow_forwards && !chan(a.forwardChannel)) add('fwd_channel', cfg.w_fwd_channel, a.forwardChannel.username ?? String(a.forwardChannel.id));
  if (m.sender_chat && m.sender_chat.id !== m.chat.id && !chan(m.sender_chat)) add('sender_chat', cfg.w_sender_chat, m.sender_chat.username ?? String(m.sender_chat.id));
  const tg = a.links.filter((l) => l.tg && l.tg.kind !== 'share' && l.tg.kind !== 'private' && !known(l.tg.name, env));
  if (!cfg.allow_tme && tg.some((l) => l.tg.kind !== 'bot')) add('tme', cfg.w_tme, tg.find((l) => l.tg.kind !== 'bot').tg.name);
  const botMention = a.mentions.find((n) => /bot$/.test(n) && !known(n, env));
  if (!cfg.allow_bots && (tg.some((l) => l.tg.kind === 'bot') || (botMention && !a.isCommand))) add('bot', cfg.w_bot, botMention ?? null);
  const ext = a.links.filter((l) => !l.tg && l.scheme !== 'tg' && !domainIn(env.lists.allow_domain, l.host));
  if (cfg.block_links && ext.length) add('link', cfg.w_link, ext[0].host);
  if (a.links.some((l) => REFERRAL.test(l.rest) && !domainIn(env.lists.allow_domain, l.host) && !known(l.tg?.name, env))) add('referral', cfg.w_referral);
  if (a.text) {
    const skel = skeleton(a.text);
    for (const k of ['gambling', 'finance', 'commercial']) { const w = any(skel, VOCAB[k]); if (w) add(k, cfg[`w_${k}`], w); }
    const w = any(skel, env.lists.ad_word); if (w) add('word', cfg.w_word, w);
  }
  if (a.phones + a.emails + a.cards >= 2) add('contacts', cfg.w_contacts, String(a.phones + a.emails + a.cards));
  return s;
}

export const riskOf = (signals) => Math.min(100, signals.reduce((n, s) => n + s.w, 0));
/** Решение по порогам: allow | log | delete | restrict. */
export const decide = (risk, cfg) => (risk >= cfg.t_restrict ? 'restrict' : risk >= cfg.t_delete ? 'delete' : risk >= cfg.t_log ? 'log' : 'allow');
