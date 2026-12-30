import { endpoint } from '../lib/core/runtime.js';
import { authorize } from '../lib/core/access.js';
import { setModule, resetModule, getCommunity, mod, blocker } from '../lib/core/community.js';
import { moduleById } from '../lib/core/registry.js';
import { AppError } from '../lib/core/errors.js';
import { audit } from '../lib/core/audit.js';
import { sendWelcome } from '../lib/moderation/join.js';
import { parseButtons } from '../lib/utilities/text.js';

export default endpoint('saveModule', async ({ chatId, id, enabled, patch, reset, preview }, { user }) => {
  const { c } = await authorize(chatId, user.id, 'settings');
  const def = moduleById(id);
  if (!def || !def.chats.includes(c.type)) throw new AppError('bad_input');
  for (const f of def.fields) if (f.type === 'buttons' && patch?.[f.key] && parseButtons(patch[f.key]).errors.length) throw new AppError('bad_buttons');
  if (reset) await resetModule(c.id, id);
  else if (enabled !== undefined || patch) await setModule(c.id, id, { enabled, patch });
  if (enabled !== undefined) await audit(c.id, { op: enabled ? 'module_on' : 'module_off', actor: user.id, target: id });
  if (patch || reset) await audit(c.id, { op: 'settings', actor: user.id, target: id, reason: reset ? 'reset' : Object.keys(patch).join(', ') });
  const next = await getCommunity(c.id);
  if (preview && id === 'welcome') { const r = await sendWelcome(next, { id: user.id, first_name: user.firstName, username: user.username }, { to: user.id, kind: preview === 'farewell' ? 'farewell' : 'welcome' }); if (!r.ok) throw new AppError(r.code === 403 ? 'start_bot' : 'tg_error', { text: r.error }); }
  return { on: mod(next, id).on, cfg: mod(next, id).cfg, blocker: blocker(next, id) };
});
