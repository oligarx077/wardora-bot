import { handler } from '../lib/core/runtime.js';
import { onCallback } from '../lib/bot/callbacks.js';

export default handler('callback_query', onCallback);
