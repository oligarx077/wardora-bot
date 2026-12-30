import { tasks } from 'sdk';
import { task } from '../lib/core/runtime.js';
import { cleanup, abandoned } from '../lib/core/sweep.js';
import { purgeCommunity } from '../lib/core/lifecycle.js';

export default task('cleanup', async ({ round = 0 }) => {
  const more = await cleanup();
  if (!round) for (const r of await abandoned()) await purgeCommunity(r.chat_id);
  if (more && round < 50) await tasks.enqueue('cleanup', { round: round + 1 }, { delay: 5 });
});
