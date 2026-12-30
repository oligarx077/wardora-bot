// Обращения к Bot API: единая обработка отказов, flood control и 403.
import { api, tasks, BotApiError } from 'sdk';
import { stripTags } from '../utilities/text.js';
import { run, sql } from '../utilities/sqlx.js';
import { logError } from './errors.js';

// Отложенно повторяем только операции, повтор которых не создаёт дублей.
export const RETRYABLE = ['deleteMessage', 'deleteMessages', 'restrictChatMember', 'banChatMember', 'unbanChatMember',
  'banChatSenderChat', 'approveChatJoinRequest', 'declineChatJoinRequest', 'setChatPermissions', 'editMessageReplyMarkup'];
const MAX_ATTEMPTS = 3;

/** Вызов без исключения: { ok, result } либо { ok: false, code, error, retryAfter }. */
export async function tryApi(method, params, { attempt = 1, place = null } = {}) {
  try {
    return { ok: true, result: await api[method](params) };
  } catch (e) {
    if (!(e instanceof BotApiError)) throw e;
    const retryAfter = e.parameters?.retry_after ?? null;
    if (retryAfter && RETRYABLE.includes(method) && attempt < MAX_ATTEMPTS) {
      try {
        await tasks.enqueue('apiRetry', { method, params, attempt: attempt + 1 }, { delay: Math.min(retryAfter + 1, 3600) });
        return { ok: false, code: 429, error: e.description, retryAfter, queued: true };
      } catch (te) { await logError(`enqueue:${method}`, te, params?.chat_id); }
    }
    if (e.code === 403 && params?.chat_id > 0) await run(sql`UPDATE users SET started = 0 WHERE id = ${params.chat_id}`);
    // Ожидаемые 400/403 не засоряют журнал, если место вызова не попросило иного.
    if (e.code >= 429 || place) await logError(place ?? method, e, params?.chat_id);
    return { ok: false, code: e.code, error: e.description, retryAfter };
  }
}

const isMarkupError = (r) => !r.ok && r.code === 400 && /parse entities|unsupported start tag|can't find end/i.test(r.error ?? '');

/** Отправка HTML; если шаблон администратора содержит неверную разметку — обычным текстом. */
export async function send(chatId, text, extra = {}) {
  const base = { chat_id: chatId, link_preview_options: { is_disabled: true }, ...extra };
  const r = await tryApi('sendMessage', { ...base, text, parse_mode: 'HTML' });
  return isMarkupError(r) ? tryApi('sendMessage', { ...base, text: stripTags(text) }) : r;
}

export async function edit(chatId, messageId, text, markup) {
  return tryApi('editMessageText', {
    chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML',
    link_preview_options: { is_disabled: true }, reply_markup: markup ?? { inline_keyboard: [] },
  });
}

const MEDIA = { photo: 'sendPhoto', video: 'sendVideo', animation: 'sendAnimation', document: 'sendDocument', audio: 'sendAudio', voice: 'sendVoice', video_note: 'sendVideoNote', sticker: 'sendSticker' };
export const canSendKind = (kind) => kind in MEDIA;

export async function sendMedia(chatId, media, caption, extra = {}) {
  const method = MEDIA[media.kind];
  if (!method) return { ok: false, code: 400, error: 'unsupported media kind' };
  const base = { chat_id: chatId, [media.kind]: media.file_id, ...extra };
  if (!caption || media.kind === 'video_note' || media.kind === 'sticker') return tryApi(method, base);
  const r = await tryApi(method, { ...base, caption, parse_mode: 'HTML' });
  return isMarkupError(r) ? tryApi(method, { ...base, caption: stripTags(caption) }) : r;
}

export const answer = (id, text, alert = false) =>
  tryApi('answerCallbackQuery', { callback_query_id: id, ...(text ? { text: text.slice(0, 200), show_alert: alert } : {}) });
