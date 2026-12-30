// Модель Telegram: чаты, права, участники, сообщения. Отказывает там же, где Bot API.
const ADMIN = { can_delete_messages: true, can_restrict_members: true, can_invite_users: true, can_pin_messages: true, can_change_info: true, can_manage_topics: true, can_post_messages: true, can_edit_messages: true };
export const BOT_ID = 7000000001;
const now = () => Math.floor(Date.now() / 1000);
export const telegram = {
  chats: new Map(), calls: [], fail: {}, nextId: 1000,
  reset() { this.chats.clear(); this.calls = []; this.fail = {}; this.nextId = 1000; },
  chat(id, { type = 'supergroup', title = 'Test', owner = 1, bot = ADMIN, ...rest } = {}) {
    const c = { id, type, title, members: new Map(), messages: new Map(), permissions: { can_send_messages: true, can_send_polls: false }, ...rest };
    c.members.set(owner, { status: 'creator' }); if (bot) c.members.set(BOT_ID, { status: 'administrator', ...bot }); this.chats.set(id, c); return c;
  },
  of(method) { return this.calls.filter((c) => c.method === method).map((c) => c.params); },
  async call(method, params, Err) {
    this.calls.push({ method, params: { ...params } });
    const planned = this.fail[method]?.shift?.(); if (planned) { if (planned.network) throw new Error('network'); throw new Err(method, planned.code, planned.description, planned.parameters); }
    const bad = (d, code = 400) => { throw new Err(method, code, `Bad Request: ${d}`); };
    const c = this.chats.get(params.chat_id); const priv = !c && typeof params.chat_id === 'number' && params.chat_id > 0;
    const right = (r) => { const b = c?.members.get(BOT_ID); if (!b) bad('bot is not a member', 403); if (!b[r]) bad('not enough rights'); };
    const target = () => { const m = c.members.get(params.user_id); if (['creator', 'administrator'].includes(m?.status)) bad("can't remove chat owner"); return m; };
    const post = (extra = {}) => { if (!c && !priv) bad('chat not found'); if (c?.type === 'channel') right('can_post_messages'); const m = { message_id: ++this.nextId, chat: { id: params.chat_id, type: c?.type ?? 'private' }, date: now(), ...extra }; c?.messages.set(m.message_id, m); return m; };
    for (const f of [params.text, params.caption]) if (f && params.parse_mode === 'HTML') { const open = (f.match(/<[a-z][^>]*>/gi) ?? []).length, close = (f.match(/<\/[a-z-]+>/gi) ?? []).length; if (open !== close || /<(?!\/?(a|b|i|u|s|code|pre|blockquote|tg-spoiler|tg-emoji)\b)/i.test(f)) bad("can't parse entities"); if (f.length > 9000) bad('message is too long'); }
    for (const row of params.reply_markup?.inline_keyboard ?? []) for (const b of row) { if (!b.text) bad('button text empty'); if (b.callback_data && Buffer.byteLength(b.callback_data) > 64) bad(`BUTTON_DATA_INVALID ${b.callback_data}`); if (b.web_app && !priv) bad('BUTTON_TYPE_INVALID'); }
    switch (method) {
      case 'getMe': return { id: BOT_ID, username: 'WardoraBot', can_read_all_group_messages: true };
      case 'getChatMember': { if (!c) bad('chat not found'); const m = c.members.get(params.user_id) ?? { status: 'left' }; return { ...m, user: { id: params.user_id, first_name: m.name ?? `U${params.user_id}`, is_bot: params.user_id === BOT_ID } }; }
      case 'getChatAdministrators': return [...c.members].filter(([, m]) => ['creator', 'administrator'].includes(m.status)).map(([id, m]) => ({ ...m, user: { id, first_name: m.name ?? `U${id}`, is_bot: id === BOT_ID } }));
      case 'getChatMemberCount': return c.members.size;
      case 'getChat': return { id: c.id, type: c.type, title: c.title, permissions: c.permissions, linked_chat_id: c.linked };
      case 'restrictChatMember': { right('can_restrict_members'); if (c.type !== 'supergroup') bad('method is available only for supergroups'); target(); const free = Object.values(params.permissions).every(Boolean); c.members.set(params.user_id, free ? { status: 'member' } : { status: 'restricted', is_member: true, ...params.permissions, until_date: params.until_date ?? 0 }); return true; }
      case 'banChatMember': right('can_restrict_members'); target(); c.members.set(params.user_id, { status: 'kicked', until_date: params.until_date ?? 0 }); return true;
      case 'unbanChatMember': right('can_restrict_members'); if (c.members.get(params.user_id)?.status === 'kicked') c.members.set(params.user_id, { status: 'left' }); return true;
      case 'deleteMessage': { if (priv) return true; right('can_delete_messages'); const m = c.messages.get(params.message_id); if (m && now() - m.date > 172800) bad("message can't be deleted"); c.messages.delete(params.message_id); return true; }
      case 'deleteMessages': if (params.message_ids.length > 100) bad('too many'); right('can_delete_messages'); params.message_ids.forEach((i) => c.messages.delete(i)); return true;
      case 'setChatPermissions': right('can_restrict_members'); c.permissions = params.permissions; return true;
      case 'sendMessage': if (!params.text) bad('message text is empty'); if (params.text.replace(/<[^>]+>/g, '').length > 4096) bad('message is too long'); return post({ text: params.text });
      case 'sendPhoto': case 'sendVideo': case 'sendDocument': case 'sendAnimation': case 'sendAudio': return post({ caption: params.caption });
      case 'sendMediaGroup': if (params.media.length < 2 || params.media.length > 10) bad('wrong album'); return params.media.map(() => post());
      case 'copyMessage': return { message_id: ++this.nextId };
      default: return true;
    }
  },
};
