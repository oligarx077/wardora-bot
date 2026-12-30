// Обёртки точек входа: дедупликация обновлений, ошибки, лимит частоты, проверка вызова.
import { cache, EndpointError } from 'sdk';
import { AppError, logError } from './errors.js';
import { touchUser } from './users.js';
import { plain } from '../localization/index.js';

export const handler = (name, fn) => async (payload, ctx) => {
  const updateId = ctx?.update?.update_id;
  try {
    if (updateId && !(await cache.add(`upd:${updateId}`, 1, { ttl: 3600 }))) return;
  } catch (e) { await logError('cache', e); } // кеш недоступен — санкции всё равно защищены claim()
  try { await fn(payload, ctx); } catch (e) { await logError(name, e, payload?.chat?.id ?? payload?.message?.chat?.id); }
};

export const task = (name, fn) => async (input, ctx) => {
  try { await fn(input ?? {}, ctx ?? {}); } catch (e) { await logError(`task:${name}`, e, input?.chatId); }
};

/** Endpoint: пользователь берётся только из проверенного платформой initData. */
export const endpoint = (name, fn, { perMinute = 90 } = {}) => async (input, ctx) => {
  const tgUser = ctx?.initData?.user;
  if (!tgUser?.id) throw new EndpointError('Unauthorized', { code: 'unauthorized' });
  const user = await touchUser(tgUser);
  const lang = user.panelLang ?? user.lang ?? 'uz';
  try {
    const n = await cache.incr(`rl:${name}:${user.id}`, 1, { ttl: 60 }).catch(() => 0);
    if (n > perMinute) throw new AppError('rate_limited');
    return await fn(input ?? {}, { user, lang });
  } catch (e) {
    if (e instanceof AppError) throw new EndpointError(plain(lang, `e.${e.code}`, e.params), { code: e.code });
    await logError(`endpoint:${name}`, e);
    throw new EndpointError(plain(lang, 'e.internal'), { code: 'internal' });
  }
};
