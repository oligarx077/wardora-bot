// Первичная настройка. Запуск разработчиком:
//   npx tgcloud run tasks/setup '{ superAdminId: 123456789, miniAppUrl: "https://app….tgcloud.ai/" }'
// Повторный запуск безопасен.
import { api } from 'sdk';
import { setPlatform, platform } from '../lib/core/platform.js';
import { DICTS, plain } from '../lib/localization/index.js';

const PRIVATE = ['start', 'settings', 'stats', 'id', 'privacy', 'help'];
const EVERYONE = ['rules', 'report', 'warns', 'help'];
const ADMINS = ['settings', 'stats', 'ban', 'unban', 'kick', 'mute', 'unmute', 'warn', 'unwarn', 'warns', 'resetwarns', 'del', 'purge', 'info', 'report', 'rules', 'pin', 'unpin', 'lock', 'unlock', 'adpermit', 'help'];
const LANGS = ['default', ...Object.keys(DICTS)];

export default async function ({ superAdminId, miniAppUrl, privacy = true, lang }) {
  if (lang !== undefined && !LANGS.includes(lang)) throw new Error(`lang: ожидается одно из ${LANGS.join(', ')}`);
  const me = await api.getMe(); const patch = { bot_id: me.id, bot_username: me.username };
  if (superAdminId !== undefined) {
    const ids = [superAdminId].flat();
    if (!ids.every((x) => Number.isSafeInteger(x) && x > 0)) throw new Error('superAdminId: ожидается числовой Telegram User ID');
    patch.super_admins = ids;
  }
  if (miniAppUrl !== undefined) {
    if (!/^https:\/\/[^\s]+$/.test(miniAppUrl)) throw new Error('miniAppUrl: ожидается адрес https://');
    patch.mini_app_url = miniAppUrl;
  }
  await setPlatform(patch);
  // Режим приватности выключаем: иначе в группах, где бот не администратор, сообщения не приходят.
  if (privacy) await api.setMySettings({ can_join_groups: true, can_read_all_group_messages: true });
  const cmds = (list, l) => list.map((c) => ({ command: c, description: plain(l, `cmd.${c}`) }));
  let name = 'ok';
  // Английский пишем дважды: без языка (для всех, у кого нет своего перевода) и явно, чтобы заменить ранее заданный 'en'.
  // Запросы идут параллельно, а lang позволяет настроить один язык за запуск: у запуска жёсткий лимит времени (3 с).
  const codes = lang === undefined ? LANGS : [lang];
  await Promise.all(codes.map(async (code) => {
    const l = code === 'default' ? 'en' : code; const target = code === 'default' ? {} : { language_code: code };
    const commands = (list, type) => api.setMyCommands({ commands: cmds(list, l), scope: { type }, ...target });
    // Смена имени жёстко ограничена по частоте: пишем только при отличии, отказ не прерывает настройку.
    const rename = async () => {
      try {
        const want = plain(l, 'bot.name');
        if ((await api.getMyName(target)).name !== want) await api.setMyName({ name: want, ...target });
      } catch (e) { name = e.description ?? e.message; }
    };
    await Promise.all([
      // Область default показывает BotFather, и она же запасная для остальных чатов.
      commands(PRIVATE, 'default'), commands(PRIVATE, 'all_private_chats'), commands(EVERYONE, 'all_group_chats'), commands(ADMINS, 'all_chat_administrators'),
      rename(),
      api.setMyDescription({ description: plain(l, 'bot.description'), ...target }),
      api.setMyShortDescription({ short_description: plain(l, 'bot.short'), ...target }),
    ]);
  }));
  const p = await platform();
  if (p.mini_app_url) await api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'Panel', web_app: { url: p.mini_app_url } } });
  return { bot: me.username, languages: codes, name, can_read_all_group_messages: me.can_read_all_group_messages, super_admins: p.super_admins, mini_app_url: p.mini_app_url };
}
