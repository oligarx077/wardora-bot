// Сообщения личного чата: /start, диалоги ввода, медиа и ссылки.
import { send } from '../core/telegram.js';
import { touchUser, getDialog, setDialog } from '../core/users.js';
import { authorize } from '../core/access.js';
import { setModule, addEntry, getCommunity, blocker } from '../core/community.js';
import { moduleById, modulesFor, coerce } from '../core/registry.js';
import { AppError } from '../core/errors.js';
import { audit } from '../core/audit.js';
import { t, plain } from '../localization/index.js';
import { parseButtons, esc } from '../utilities/text.js';
import { parseDateTime } from '../utilities/time.js';
import { messageHtml } from '../utilities/entities.js';
import { fileOf } from '../moderation/content.js';
import { parseCommand } from '../moderation/commands.js';
import * as posts from '../publishing/posts.js';
import { saveResponse } from '../publishing/responses.js';
import { detectPlatform, copyByLink } from '../media/tools.js';
import * as S from './screens.js';

const show = (id, s) => send(id, s.text, { reply_markup: { inline_keyboard: s.kb } });

const DIALOGS = {
  async field(m, d, user) {
    const f = moduleById(d.mod)?.fields[d.i]; if (!f) throw new AppError('bad_input');
    await authorize(d.chat, user.id, 'settings');
    const raw = m.text?.trim() ?? ''; const clear = raw === '-'; let v;
    if (f.type === 'int') v = coerce(f, raw);
    else if (f.type === 'media') { const file = fileOf(m); v = clear ? null : coerce(f, file && { kind: file.kind, file_id: file.file_id }); }
    else if (f.type === 'buttons') { v = clear ? '' : raw; const { errors } = parseButtons(v); if (errors.length) throw new AppError('bad_buttons'); }
    else v = clear ? '' : coerce(f, m.text ? messageHtml(m) : undefined);
    if (v === undefined) throw new AppError('bad_value');
    await setModule(d.chat, d.mod, { patch: { [f.key]: v } });
    await audit(d.chat, { op: 'settings', actor: user.id, target: d.mod, reason: f.key });
    await setDialog(user.id, null);
    return S.moduleScreen(await getCommunity(d.chat), d.mod, user.lang, Math.floor(d.i / 9));
  },
  async list(m, d, user) {
    const { c } = await authorize(d.chat, user.id, 'lists'); let ok = 0;
    const src = m.forward_origin?.type === 'user' && /user|permit/.test(d.kind) ? String(m.forward_origin.sender_user.id) : m.text ?? '';
    for (const line of src.split('\n').filter((x) => x.trim()).slice(0, 50)) { await addEntry(c.id, d.kind, line, { by: user.id }); ok++; }
    if (!ok) throw new AppError('bad_value');
    await audit(c.id, { op: 'list', actor: user.id, target: d.kind, reason: `+${ok}` }); await setDialog(user.id, null);
    return S.listScreen(c, d.kind, user.lang);
  },
  async post(m, d, user) {
    if (d.step === 'buttons') await posts.updatePost(d.id, user.id, { buttons: m.text === '-' ? '' : m.text ?? '' });
    else if (d.step === 'time') { const p = await posts.getPost(d.id, user.id); const ts = parseDateTime(m.text, p.tz); if (!ts) throw new AppError('bad_time'); await posts.schedulePost(d.id, user.id, ts); }
    else {
      const f = fileOf(m); if (f) await posts.addMedia(d.id, user.id, f, m.message_id);
      const html = messageHtml(m); if (html) await posts.updatePost(d.id, user.id, { text: html });
      if (!f && !html) throw new AppError('bad_media');
      // Элементы альбома приходят отдельными сообщениями: отвечаем только на первый с подписью.
      if (m.media_group_id && !m.caption) return null;
      return { text: t(user.lang, 'post.more'), kb: [[S.btn(plain(user.lang, 'b.done'), `p:${d.id}`)]] };
    }
    await setDialog(user.id, null); return S.postScreen(d.id, user);
  },
  async resp(m, d, user) {
    await authorize(d.chat, user.id, 'settings');
    if (!d.pattern) { const pattern = (m.text ?? '').trim(); if (!pattern || pattern.length > 100) throw new AppError('bad_value'); await setDialog(user.id, { ...d, pattern }); return { text: t(user.lang, 'resp.answer'), kb: [[S.btn(plain(user.lang, 'b.cancel'), `rs:${d.chat}`)]] }; }
    const f = fileOf(m);
    try { await saveResponse(d.chat, { trigger: d.trigger, pattern: d.pattern, text: messageHtml(m), media: f && { kind: f.kind, file_id: f.file_id } }); } catch (e) { await setDialog(user.id, { ...d, pattern: undefined }); throw e; }
    await audit(d.chat, { op: 'settings', actor: user.id, target: 'responses', reason: `+${d.pattern}` }); await setDialog(user.id, null);
    return S.responsesScreen(await getCommunity(d.chat), user.lang);
  },
};
const size = (n) => (n ? (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`) : '—');

export async function onPrivate(m) {
  if (!m.from || m.from.is_bot) return null;
  const user = await touchUser(m.from, { started: true }); const id = m.chat.id;
  const cmd = m.text && parseCommand(m.text);
  if (!user.lang) return show(id, S.langScreen());
  const L = user.lang;
  try {
    if (cmd) {
      await setDialog(user.id, null);
      const deep = cmd.name === 'start' && cmd.args.match(/^c_(\d+)$/);
      if (deep) return await show(id, S.community(await authorize(-Number(deep[1]), user.id, 'view', { allowInactive: true }), L));
      if (cmd.name === 'help') return await show(id, S.simple(L, 'help.private'));
      if (cmd.name === 'privacy') return await show(id, await S.privacy(L));
      if (cmd.name === 'settings') return await show(id, S.settings(user));
      if (cmd.name === 'stats') return await show(id, await S.my(user, 'st'));
      if (cmd.name === 'id') return await send(id, `<code>${user.id}</code>`);
      return await show(id, await S.home(user));
    }
    const d = await getDialog(user.id);
    if (d && DIALOGS[d.k]) { const out = await DIALOGS[d.k](m, d, user); return out ? await show(id, out) : null; }
    const f = fileOf(m); const reply = { reply_parameters: { message_id: m.message_id } };
    if (f) {
      return await send(id, [`<b>${t(L, `ct.${f.kind}`)}</b>`, f.name ? esc(f.name) : '', `${t(L, 'media.size')}: ${size(f.size)}`, f.width ? `${f.width}×${f.height}` : '', f.duration ? `${f.duration} ${t(L, 'u.s')}` : '', `<code>${f.file_unique_id}</code>`].filter(Boolean).join('\n'),
        { ...reply, reply_markup: { inline_keyboard: [[S.btn(plain(L, 'media.save'), 'ms')]] } });
    }
    const url = (m.text ?? '').match(/https?:\/\/\S+/)?.[0];
    if (url && /^https?:\/\/(www\.)?(t|telegram)\.me\//i.test(url)) return await copyByLink(user.id, url);
    const p = url && detectPlatform(url);
    if (p) {
      return await send(id, `<b>${t(L, `pf.${p.platform}`)}</b>\n${t(L, p.valid ? 'bm.valid' : 'bm.invalid')}\n\n${t(L, 'bm.no_download')}`,
        { ...reply, reply_markup: { inline_keyboard: [[...(p.valid ? [S.btn(plain(L, 'bm.save'), 'bs')] : []), { text: plain(L, 'bm.open'), url: p.url }]] } });
    }
    return await show(id, await S.home(user));
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    return send(id, `⚠️ ${esc(plain(L, `e.${e.code}`, e.params))}`);
  }
}
/** Карточка подключения: права, доступные функции, выбор профиля. */
export async function sendOnboarding(c, userId, L) {
  const list = modulesFor(c.type); const ok = list.filter((x) => !blocker(c, x.id)); const no = list.filter((x) => Array.isArray(blocker(c, x.id)));
  const text = [t(L, 'onb.title', { chat: c.title, type: plain(L, `type.${c.isForum ? 'forum' : c.type}`) }), '', `✅ ${t(L, 'onb.ok')}: ${ok.map((x) => t(L, `m.${x.id}`)).join(', ')}`,
    no.length ? `🔒 ${t(L, 'onb.no')}: ${no.map((x) => `${t(L, `m.${x.id}`)} (${blocker(c, x.id).map((r) => plain(L, `right.${r}`)).join(', ')})`).join('; ')}` : '', c.type === 'group' ? `\nℹ️ ${t(L, 'onb.basic')}` : '',
    '', t(L, c.type === 'channel' ? 'onb.channel' : 'onb.choose')].filter((x) => x !== null).join('\n').replace(/\n{3,}/g, '\n\n');
  const kb = c.type === 'channel' ? [[S.btn(plain(L, 'b.modules'), `cm:${c.id}`)]] : [...S.profiles(c, L).kb.slice(0, -1), [S.btn(plain(L, 'b.modules'), `cm:${c.id}`)]];
  return send(userId, text, { reply_markup: { inline_keyboard: kb } });
}
