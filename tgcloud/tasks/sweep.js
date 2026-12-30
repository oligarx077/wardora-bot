// Расписание: каждую минуту. Публикации, удаления, CAPTCHA, снятие /lock.
import { task } from '../lib/core/runtime.js';
import { sweep } from '../lib/core/sweep.js';

export default task('sweep', sweep);
