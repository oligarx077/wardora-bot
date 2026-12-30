import { handler } from '../lib/core/runtime.js';
import { onBotStatus } from '../lib/core/lifecycle.js';
import { getUser } from '../lib/core/users.js';
import { platform } from '../lib/core/platform.js';
import { send } from '../lib/core/telegram.js';
import { scheduleDelete } from '../lib/moderation/sanctions.js';
import { sendOnboarding } from '../lib/bot/private.js';
import { t, plain } from '../lib/localization/index.js';

export default handler('my_chat_member', async (upd) => {
  const r = await onBotStatus(upd);
  if (!r?.isNew || !r.actorId) return;
  const user = await getUser(r.actorId); const lang = user?.lang ?? r.c.lang;
  if (user?.started && (await sendOnboarding(r.c, user.id, lang)).ok) return;
  if (r.c.type === 'channel') return; // в канал служебные подсказки не публикуем
  const p = await platform();
  const m = await send(r.c.id, t(lang, 'onb.group'), { reply_markup: { inline_keyboard: [[{ text: plain(lang, 'b.open_settings'), url: `https://t.me/${p.bot_username}?start=c_${String(r.c.id).slice(1)}` }]] } });
  if (m.ok) await scheduleDelete(r.c.id, m.result.message_id, 600);
});
