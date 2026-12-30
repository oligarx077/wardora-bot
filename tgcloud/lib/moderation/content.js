// Разбор сообщения: тип, ссылки, упоминания. Без запросов к внешним сайтам.
const SERVICE = {
  new_chat_members: 'join', left_chat_member: 'leave', new_chat_title: 'title', new_chat_photo: 'photo', delete_chat_photo: 'photo_deleted',
  pinned_message: 'pinned', message_auto_delete_timer_changed: 'timer', video_chat_scheduled: 'video_chat', video_chat_started: 'video_chat',
  video_chat_ended: 'video_chat', video_chat_participants_invited: 'video_chat', forum_topic_created: 'topics', forum_topic_edited: 'topics',
  forum_topic_closed: 'topics', forum_topic_reopened: 'topics', general_forum_topic_hidden: 'topics', general_forum_topic_unhidden: 'topics',
  boost_added: 'boost', chat_background_set: 'other', proximity_alert_triggered: 'other', giveaway_created: 'other', giveaway_completed: 'other',
  paid_message_price_changed: 'other', direct_message_price_changed: 'other', checklist_tasks_done: 'other', checklist_tasks_added: 'other',
  poll_option_added: 'other', poll_option_deleted: 'other', chat_owner_left: 'other', chat_owner_changed: 'other', community_chat_added: 'other',
  community_chat_joined: 'join', community_chat_removed: 'other', gift: 'other', unique_gift: 'other', users_shared: 'other', chat_shared: 'other',
  write_access_allowed: 'other', connected_website: 'other', suggested_post_approved: 'other', suggested_post_declined: 'other', ton_wallet_transfer: 'other',
  // Удалить нельзя (deleteMessage): создание супергруппы и канала.
  group_chat_created: 'created', supergroup_chat_created: 'created', channel_chat_created: 'created', migrate_to_chat_id: 'migrate', migrate_from_chat_id: 'migrate',
};
export function serviceType(m) {
  for (const k of Object.keys(SERVICE)) {
    if (m[k] === undefined) continue;
    if (k === 'new_chat_members') return m.from && m.new_chat_members.some((u) => u.id === m.from.id) ? 'join' : 'added';
    if (k === 'left_chat_member') return m.from && m.left_chat_member.id === m.from.id ? 'leave' : 'kicked';
    return SERVICE[k];
  }
  return null;
}

export function contentType(m) {
  for (const k of ['animation', 'sticker', 'video_note', 'voice', 'video', 'photo', 'audio', 'document', 'poll', 'contact', 'venue', 'location']) {
    if (m[k]) return k === 'venue' ? 'location' : k;
  }
  if (m.live_photo) return 'photo';
  if (m.paid_media) return 'photo';
  return 'text';
}
export function fileOf(m) {
  const kind = contentType(m);
  const f = kind === 'photo' ? m.photo?.[m.photo.length - 1] : m[kind];
  return f?.file_id ? { kind, file_id: f.file_id, file_unique_id: f.file_unique_id, name: f.file_name ?? null, mime: f.mime_type ?? null, size: f.file_size ?? null, width: f.width, height: f.height, duration: f.duration } : null;
}

const URL_RE = /(?:https?:\/\/|tg:\/\/)[^\s<>"']+|(?:[a-z0-9а-яё](?:[a-z0-9а-яё-]*[a-z0-9а-яё])?\.)+(?:com|net|org|info|biz|ru|uz|kz|kg|tj|me|io|app|site|online|shop|store|xyz|top|club|pro|vip|win|bet|casino|link|click|live|fun|space|website|tech|dev|ai|co|cc|gg|su|рф|ua|by|tv|ws|ly|to|gl|gd|in|uk|de|fr|cn)(?![a-zа-яё0-9.-])(?:\/[^\s<>"']*)?/gi;

/** Домен и путь без класса URL (его наличие в среде не документировано). */
export function parseUrl(raw) {
  const m = String(raw).trim().match(/^(?:(https?|tg):\/\/)?([^/?#\s]+)([^\s]*)$/i);
  if (!m) return null;
  const scheme = (m[1] ?? 'https').toLowerCase();
  const host = m[2].toLowerCase().replace(/^[^@]*@/, '').replace(/:\d+$/, '').replace(/^www\./, '').replace(/\.$/, '');
  if (scheme !== 'tg' && !/^[^\s.]+(\.[^\s.]+)+$/.test(host)) return null;
  return { scheme, host, rest: m[3] ?? '', url: `${scheme}://${m[2]}${m[3] ?? ''}` };
}

// t.me/имя/тема/сообщение: номер сообщения — последнее число пути.
const lastId = (parts) => Number(parts.filter((x) => /^\d+$/.test(x)).pop()) || null;

/** Классификация ссылки Telegram: invite | bot | user (канал, группа или человек) | private | share. */
export function telegramLink(u) {
  const path = u.rest.replace(/^\/+/, '');
  if (u.scheme === 'tg') {
    const q = u.rest;
    if (u.host === 'join' || /[?&]invite=/.test(q)) return { kind: 'invite', name: null };
    const d = q.match(/[?&]domain=([a-z0-9_]+)/i)?.[1];
    return d ? { kind: /bot$/i.test(d) ? 'bot' : 'user', name: d.toLowerCase() } : { kind: 'share', name: null };
  }
  const sub = u.host.match(/^([a-z0-9_]{4,32})\.t\.me$/)?.[1];
  if (sub) return { kind: /bot$/.test(sub) ? 'bot' : 'user', name: sub };
  if (!['t.me', 'telegram.me', 'telegram.dog'].includes(u.host)) return null;
  if (/^(\+|joinchat\/|addlist\/)/i.test(path)) return { kind: 'invite', name: null };
  const p = path.replace(/^s\//, '').split(/[/?#]/); const name = (p[0] ?? '').toLowerCase();
  if (name === 'c') return { kind: 'private', name: null, chatId: Number(`-100${p[1]}`), messageId: lastId(p.slice(2)) };
  if (!/^[a-z][a-z0-9_]{3,31}$/.test(name) || ['share', 'proxy', 'socks', 'addstickers', 'addemoji', 'addtheme', 'setlanguage', 'iv', 'login', 'invoice', 'confirmphone'].includes(name)) return { kind: 'share', name: null };
  return { kind: /bot$/.test(name) ? 'bot' : 'user', name, messageId: lastId(p.slice(1)) };
}

/** Единая сводка по сообщению для всех детекторов. */
export function analyze(m) {
  const text = m.text ?? m.caption ?? '';
  const ents = m.entities ?? m.caption_entities ?? [];
  const links = []; const mentions = []; let commands = 0;
  const push = (raw, shown = null) => {
    const u = parseUrl(raw);
    if (!u) return;
    let hidden = false;
    if (shown !== null) { // видимый текст выглядит как другой домен
      const s = parseUrl(shown.trim());
      hidden = !!s && /\./.test(s.host) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s.host) && s.host !== u.host;
    }
    if (!links.some((l) => l.url === u.url)) links.push({ ...u, hidden, masked: shown !== null, tg: telegramLink(u) });
  };
  for (const e of ents) {
    const part = text.slice(e.offset, e.offset + e.length);
    if (e.type === 'text_link') push(e.url, part);
    else if (e.type === 'url') push(part);
    else if (e.type === 'mention') mentions.push(part.slice(1).toLowerCase());
    else if (e.type === 'text_mention') mentions.push(`id${e.user.id}`);
    else if (e.type === 'bot_command' && e.offset === 0) commands++;
  }
  if (!ents.some((e) => e.type === 'url')) for (const u of text.replace(/@[a-z0-9_.-]+/gi, ' ').match(URL_RE) ?? []) push(u);
  for (const row of m.reply_markup?.inline_keyboard ?? []) for (const b of row) if (b.url) push(b.url, b.text);
  return {
    text, links, mentions, isCommand: commands > 0, type: contentType(m), file: fileOf(m),
    phones: new Set((text.match(/(?:\+|\b)\d[\d\s().-]{7,}\d/g) ?? []).map((p) => p.replace(/\D/g, '')).filter((p) => p.length >= 9 && p.length <= 15)).size,
    emails: (text.match(/[\w.+-]+@[\w-]+\.[a-z]{2,}/gi) ?? []).length,
    cards: ents.filter((e) => e.type === 'bank_card_number').length,
    forwardChannel: m.forward_origin?.type === 'channel' ? m.forward_origin.chat : null,
    forwarded: !!m.forward_origin,
  };
}
