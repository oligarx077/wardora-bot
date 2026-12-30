import { endpoint } from '../lib/core/runtime.js';
import { authorize } from '../lib/core/access.js';
import { audit } from '../lib/core/audit.js';
import { AppError } from '../lib/core/errors.js';
import { listResponses, saveResponse, deleteResponse } from '../lib/publishing/responses.js';

export default endpoint('responses', async ({ chatId, action, item, id }, { user }) => {
  const { c } = await authorize(chatId, user.id, 'settings');
  if (action === 'save') { if (!item || typeof item !== 'object') throw new AppError('bad_input'); await saveResponse(c.id, item); await audit(c.id, { op: 'settings', actor: user.id, target: 'responses', reason: String(item.pattern) }); }
  if (action === 'delete') { await deleteResponse(c.id, id); await audit(c.id, { op: 'settings', actor: user.id, target: 'responses', reason: `-${id}` }); }
  return { items: await listResponses(c.id) };
});
