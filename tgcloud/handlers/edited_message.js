import { handler } from '../lib/core/runtime.js';
import { onGroupEdit } from '../lib/bot/group.js';

export default handler('edited_message', (m) => (m.chat.type === 'private' ? null : onGroupEdit(m)));
