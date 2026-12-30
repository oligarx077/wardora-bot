import { endpoint } from '../lib/core/runtime.js';
import { authorize } from '../lib/core/access.js';
import { AppError } from '../lib/core/errors.js';
import { one, sql } from '../lib/utilities/sqlx.js';
import { parseDateTime, toUnix } from '../lib/utilities/time.js';
import * as P from '../lib/publishing/posts.js';

const ok = (r) => { if (!r.ok) throw new AppError(r.code === 403 ? 'start_bot' : 'tg_error', { text: r.error }); };
export default endpoint('posts', async (x, { user }) => {
  const uid = user.id;
  switch (x.action) {
    case undefined: case 'list': return { items: await P.listPosts(uid) };
    case 'create': return P.getPost(await P.createPost(uid, x.tz), uid);
    case 'get': return P.getPost(x.id, uid);
    case 'save': if (Array.isArray(x.targets)) await P.setTargets(x.id, uid, x.targets); return P.updatePost(x.id, uid, x.patch ?? {});
    case 'media': { // только файлы из личной библиотеки пользователя
      const f = await one(sql`SELECT kind, file_id FROM media_files WHERE id = ${x.fileId} AND user_id = ${uid}`); if (!f) throw new AppError('not_found');
      await P.addMedia(x.id, uid, f); return P.getPost(x.id, uid);
    }
    case 'clearMedia': await P.clearMedia(x.id, uid); return P.getPost(x.id, uid);
    case 'preview': { const p = await P.getPost(x.id, uid); P.validatePost(p); ok(await P.deliver(uid, p)); return p; }
    case 'schedule': { const p = await P.getPost(x.id, uid); const ts = parseDateTime(x.at, p.tz); if (!ts) throw new AppError('bad_time'); await P.schedulePost(x.id, uid, ts); return P.getPost(x.id, uid); }
    case 'publish': await P.publishNow(x.id, uid); return P.getPost(x.id, uid);
    case 'cancel': await P.cancelPost(x.id, uid); return P.getPost(x.id, uid);
    case 'delete': await P.removePost(x.id, uid); return { deleted: true };
    case 'calendar': {
      const { c } = await authorize(x.chatId, uid, 'posts'); const m = String(x.month).match(/^(\d{4})-(\d{2})$/); if (!m) throw new AppError('bad_input');
      const [y, mo] = [Number(m[1]), Number(m[2])];
      return { tz: c.tz, items: await P.calendar(c.id, toUnix(y, mo, 1, 0, 0, c.tz), toUnix(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1, 1, 0, 0, c.tz)) };
    }
    case 'detach': { const { c } = await authorize(x.chatId, uid, 'posts'); await P.detachPost(x.id, c.id, uid); return { ok: true }; }
    default: throw new AppError('bad_input');
  }
});
