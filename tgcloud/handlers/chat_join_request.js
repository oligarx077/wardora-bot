import { handler } from '../lib/core/runtime.js';
import { ensureCommunity } from '../lib/core/lifecycle.js';
import { onJoinRequest } from '../lib/moderation/join.js';

export default handler('chat_join_request', async (req) => {
  const c = await ensureCommunity(req.chat);
  if (c?.status === 'active') await onJoinRequest(c, req);
});
