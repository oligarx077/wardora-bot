import { task } from '../lib/core/runtime.js';
import { purgeCommunity } from '../lib/core/lifecycle.js';

export default task('purge', ({ chatId }) => purgeCommunity(chatId));
