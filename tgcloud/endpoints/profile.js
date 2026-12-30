import { endpoint } from '../lib/core/runtime.js';
import { AppError } from '../lib/core/errors.js';
import { setUser, LANGS } from '../lib/core/users.js';

export default endpoint('profile', async (x, { user }) => {
  const patch = {};
  if ('lang' in x) { if (!LANGS.includes(x.lang)) throw new AppError('bad_value'); patch.lang = x.lang; }
  if ('panelLang' in x) { if (x.panelLang !== null && !LANGS.includes(x.panelLang)) throw new AppError('bad_value'); patch.panelLang = x.panelLang; }
  if ('notifyOptIn' in x) { if (typeof x.notifyOptIn !== 'boolean') throw new AppError('bad_value'); patch.notifyOptIn = x.notifyOptIn; }
  return setUser(user.id, patch);
});
