import { task } from '../lib/core/runtime.js';
import { sweepDeletes } from '../lib/core/sweep.js';

export default task('sweepDeletes', ({ chatId }) => sweepDeletes(chatId ?? null));
