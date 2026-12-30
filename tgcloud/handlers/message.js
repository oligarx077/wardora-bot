import { handler } from '../lib/core/runtime.js';
import { onPrivate } from '../lib/bot/private.js';
import { onGroupMessage } from '../lib/bot/group.js';

export default handler('message', (m) => (m.chat.type === 'private' ? onPrivate(m) : onGroupMessage(m)));
