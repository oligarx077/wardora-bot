// Карточка сообщества и его общие настройки.
import { endpoint } from '../lib/core/runtime.js';
import { authorize, setRole, adminsOf } from '../lib/core/access.js';
import { mod, blocker, moduleList, setCommunity, applyProfile, resetAll } from '../lib/core/community.js';
import { refresh, leaveAndPurge } from '../lib/core/lifecycle.js';
import { AppError } from '../lib/core/errors.js';
import { audit } from '../lib/core/audit.js';
import { tryApi } from '../lib/core/telegram.js';
import { overview, period } from '../lib/analytics/stats.js';
import { one, sql } from '../lib/utilities/sqlx.js';
import { now } from '../lib/utilities/time.js';
import { setLogChat } from '../lib/bot/callbacks.js';
import { lockChat, unlockChat } from '../lib/moderation/commands.js';
import { cleanBy } from '../lib/moderation/sanctions.js';
import { raidActive } from '../lib/moderation/join.js';

const ACTIONS = {
  profile: ['settings', async (c, x, u) => { await applyProfile(c.id, x.value); await audit(c.id, { op: 'profile', actor: u, target: x.value }); }],
  lang: ['settings', async (c, x, u) => { await setCommunity(c.id, { lang: x.value }); await audit(c.id, { op: 'settings', actor: u, target: 'lang', reason: x.value }); }],
  notifyLang: ['settings', async (c, x, u) => { await setCommunity(c.id, { notifyLang: x.value }); await audit(c.id, { op: 'settings', actor: u, target: 'notify_lang', reason: x.value }); }],
  tz: ['settings', async (c, x, u) => { await setCommunity(c.id, { tz: x.value }); await audit(c.id, { op: 'settings', actor: u, target: 'tz', reason: x.value }); }],
  refresh: ['view', (c) => refresh(c.id)],
  log: ['roles', (c, x, u) => setLogChat(c, u, x.value ?? 0)],
  role: ['roles', async (c, x, u) => { await setRole(c.id, x.userId, x.value); await audit(c.id, { op: 'role', actor: u, target: String(x.userId), reason: x.value }); }],
  lock: ['settings', (c, x, u) => lockChat(c, u, x.seconds || null), 'can_restrict_members'],
  unlock: ['settings', (c, x, u) => unlockChat(c, u), 'can_restrict_members'],
  clean: ['moderate', (c, x, u) => cleanBy(c, x.filter, { userId: x.userId, limit: x.limit, by: u }), 'can_delete_messages'],
  reset: ['danger', async (c, x, u) => { await resetAll(c.id); await audit(c.id, { op: 'reset', actor: u }); }],
  erase: ['danger', (c) => leaveAndPurge(c.id)],
};

export default endpoint('community', async (input, { user }) => {
  const chatId = input.chatId; let result = null;
  if (input.action !== undefined) {
    if (!Object.hasOwn(ACTIONS, input.action)) throw new AppError('bad_input');
    const [cap, fn, right = null] = ACTIONS[input.action];
    const { c } = await authorize(chatId, user.id, cap, { right, fresh: cap === 'danger' || cap === 'roles' || !!right, allowInactive: ['refresh', 'erase', 'reset'].includes(input.action) });
    result = await fn(c, input, user.id);
    if (input.action === 'erase') return { erased: true };
  }
  const { c, role } = await authorize(chatId, user.id, 'view', { allowInactive: true });
  const n = c.status === 'active' ? await tryApi('getChatMemberCount', { chat_id: c.id }) : { ok: false };
  const o = await overview(c, period('7d', c.tz), { members: n.ok ? n.result : null });
  const open = (await one(sql`SELECT count(*) AS n FROM reports WHERE chat_id = ${c.id} AND status IN ('open', 'in_review')`)).n;
  const muted = (await one(sql`SELECT count(*) AS n FROM restrictions WHERE chat_id = ${c.id} AND active = 1 AND kind = 'mute' AND (until IS NULL OR until > ${now()})`)).n;
  return {
    result: typeof result === 'number' ? result : null, role, stats: o, openReports: open, muted, raid: !!(await raidActive(c.id)),
    community: { id: c.id, title: c.title, type: c.type, isForum: c.isForum, username: c.username, status: c.status, lang: c.lang, notifyLang: c.notifyLang, tz: c.tz, logChatId: c.logChatId, plan: c.plan, profile: c.profile, linkedChatId: c.linkedChatId, locked: c.locked, botRights: c.botRights },
    modules: Object.fromEntries(moduleList(c).map((m) => [m.id, { on: mod(c, m.id).on, cfg: mod(c, m.id).cfg, blocker: blocker(c, m.id) }])),
    admins: role === 'owner' ? await adminsOf(c.id) : [],
  };
});
