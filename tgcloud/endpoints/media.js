import { endpoint } from '../lib/core/runtime.js';
import { AppError } from '../lib/core/errors.js';
import * as M from '../lib/media/tools.js';

export default endpoint('media', async ({ action, id, url }, { user }) => {
  if (action === 'deleteFile') await M.deleteFile(user.id, id);
  else if (action === 'send') await M.resendFile(user.id, id);
  else if (action === 'deleteBookmark') await M.deleteBookmark(user.id, id);
  else if (action === 'saveBookmark') await M.saveBookmark(user.id, String(url ?? ''));
  else if (action === 'copy') await M.copyByLink(user.id, String(url ?? ''));
  else if (action !== undefined) throw new AppError('bad_input');
  // file_id на клиент не передаём: панель работает с внутренними номерами.
  return { files: (await M.listFiles(user.id)).map(({ file_id: _, ...f }) => f), bookmarks: await M.listBookmarks(user.id) };
});
