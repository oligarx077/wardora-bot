// Каналы: учёт публикаций, автоподпись, контроль слов и правок.
import { cache } from 'sdk';
import { ensureCommunity } from '../core/lifecycle.js';
import { mod, hasRight, lists } from '../core/community.js';
import { tryApi, send } from '../core/telegram.js';
import { audit } from '../core/audit.js';
import { claim } from '../utilities/sqlx.js';
import { messageHtml } from '../utilities/entities.js';
import { esc, stripTags } from '../utilities/text.js';
import { serviceType } from '../moderation/content.js';
import { skeleton, matchPhrase } from '../moderation/normalize.js';
import { messageLink } from '../moderation/reports.js';
import { bump } from '../analytics/stats.js';
import { t } from '../localization/index.js';

/** Правка пришла от нас: сразу после подписи (отметка живёт минуту и снимается один раз). */
const ownEdit = (c, m) => cache.delete(`sig:${c.id}:${m.message_id}`).catch(() => false);

export async function onChannelPost(m, { edited = false } = {}) {
  const c = await ensureCommunity(m.chat);
  if (!c || c.status !== 'active' || serviceType(m)) return;
  const { on, cfg } = mod(c, 'channel');
  if (!edited) await bump(c, 'posts', m.media_group_id && !(await claim(`alb:${c.id}:${m.media_group_id}`)) ? 0 : 1, m.date);
  if (!on) return;
  // Правка автора публикации. Собственная правка бота (добавление подписи) занимает ключ заранее.
  if (edited && cfg.log_edits && (await claim(`ed:${c.id}:${m.message_id}:${m.edit_date}`)) && !(await ownEdit(c, m))) {
    await audit(c.id, { op: 'post_edited', target: String(m.message_id), reason: m.author_signature ?? null });
  }
  const text = m.text ?? m.caption ?? '';
  if (cfg.word_alert && text && c.logChatId) {
    const skel = skeleton(text); const word = [...(await lists(c.id)).keyword].find((w) => matchPhrase(skel, w));
    if (word && (await claim(`wa:${c.id}:${m.message_id}`))) {
      const link = messageLink(c, m.message_id);
      await send(c.logChatId, t(c.notifyLang, 'n.word', { chat: c.title, word, link: { html: link ? `<a href="${esc(link)}">#${m.message_id}</a>` : `#${m.message_id}` } }));
    }
  }
  if (edited || !cfg.auto_sign || !cfg.signature.trim() || m.forward_origin || m.via_bot || !text || !hasRight(c, 'can_edit_messages')) return;
  if (text.includes(stripTags(cfg.signature))) return;
  const html = `${messageHtml(m)}\n\n${cfg.signature}`; const base = { chat_id: c.id, message_id: m.message_id, parse_mode: 'HTML', ...(m.reply_markup ? { reply_markup: m.reply_markup } : {}) };
  const limit = m.text ? 4096 : 1024;
  if (stripTags(html).length > limit) { await audit(c.id, { op: 'error', target: String(m.message_id), reason: 'signature', result: `>${limit}` }); return; }
  await cache.set(`sig:${c.id}:${m.message_id}`, 1, { ttl: 60 }).catch(() => {});
  const r = m.text ? await tryApi('editMessageText', { ...base, text: html, ...(m.link_preview_options ? { link_preview_options: m.link_preview_options } : {}) }) : await tryApi('editMessageCaption', { ...base, caption: html });
  if (!r.ok) await audit(c.id, { op: 'error', target: String(m.message_id), reason: 'signature', result: r.error });
}
