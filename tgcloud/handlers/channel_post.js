import { handler } from '../lib/core/runtime.js';
import { onChannelPost } from '../lib/bot/channel.js';

export default handler('channel_post', (m) => onChannelPost(m));
