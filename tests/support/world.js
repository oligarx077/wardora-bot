// Помощники сценариев: чистая база, подключённое сообщество, отправка обновлений.
import * as schema from '../../tgcloud/schema.js';
import { resetDatabase, cache, kv, queue, taskState, EndpointError } from './sdk.js';
import { telegram, BOT_ID } from './telegram.js';
import setup from '../../tgcloud/tasks/setup.js';
import { getCommunity, setModule } from '../../tgcloud/lib/core/community.js';

export { telegram, BOT_ID };
let update = 1; let messageId = 1;
export const SUPER = 999;
export const ts = () => Math.floor(Date.now() / 1000);
export async function fresh() { resetDatabase(schema); cache.clear(); kv.clear(); queue.length = 0; taskState.fail = false; telegram.reset(); await setup({ superAdminId: SUPER, miniAppUrl: 'https://app1.tgcloud.ai/' }); telegram.calls = []; }
export async function dispatch(type, payload, id = ++update) { return (await import(`../../tgcloud/handlers/${type}.js`)).default(payload, { update: { update_id: id } }); }
export const user = (id, extra = {}) => ({ id, first_name: `U${id}`, is_bot: false, ...extra });
export async function connect(id = -1001, opts = {}) {
  const c = telegram.chat(id, opts); const { type, title } = c;
  await dispatch('my_chat_member', { chat: { id, type, title, username: opts.username }, from: user(opts.owner ?? 1), date: ts(), old_chat_member: { status: 'left', user: user(BOT_ID) }, new_chat_member: { status: opts.bot === null ? 'member' : 'administrator', user: user(BOT_ID) } });
  return getCommunity(id);
}
/** Сообщение в чат: регистрируется в модели и доставляется обработчику. */
export async function say(chatId, from, text, extra = {}) {
  const chat = telegram.chats.get(chatId); const id = 100 + ++messageId;
  if (!chat.members.has(from)) chat.members.set(from, { status: 'member' });
  const entities = []; const cmd = String(text ?? '').match(/^\/\w+/); if (cmd) entities.push({ type: 'bot_command', offset: 0, length: cmd[0].length });
  const m = { message_id: id, date: ts(), chat: { id: chatId, type: chat.type, title: chat.title }, from: user(from), ...(text === null ? {} : { text, entities }), ...extra };
  chat.messages.set(id, m); await dispatch('message', m); return m;
}
export const exists = (chatId, m) => telegram.chats.get(chatId).messages.has(m.message_id);
export const pm = (from, text, extra = {}) => dispatch('message', { message_id: 100 + ++messageId, date: ts(), chat: { id: from, type: 'private' }, from: user(from), ...(text === null ? {} : { text }), ...extra });
export const press = (from, data, chat = { id: from, type: 'private' }, extra = {}) => dispatch('callback_query', { id: `q${++update}`, from: user(from), data, message: { message_id: extra.messageId ?? 5000 + update, chat, date: ts(), ...extra.message } });
export async function call(name, from, input = {}) {
  try { return JSON.parse(JSON.stringify((await (await import(`../../tgcloud/endpoints/${name}.js`)).default(input, { initData: { user: user(from) } })) ?? null)); } catch (e) { if (e instanceof EndpointError) return { error: e.parameters.code, message: e.description }; throw e; }
}
export const enable = async (chatId, id, patch) => { await setModule(chatId, id, { enabled: true, patch }); return getCommunity(chatId); };
export const join = async (chatId, id, old = { status: 'left' }) => { const chat = telegram.chats.get(chatId); chat.members.set(id, { status: 'member' }); return dispatch('chat_member', { chat: { id: chatId, type: chat.type, title: chat.title }, from: user(id), date: ts(), old_chat_member: { ...old, user: user(id) }, new_chat_member: { status: 'member', user: user(id) } }); };
