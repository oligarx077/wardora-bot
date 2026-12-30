// Первый запрос панели: пользователь, словарь, реестр модулей, сообщества.
import { endpoint } from '../lib/core/runtime.js';
import { communitiesOf } from '../lib/core/access.js';
import { isSuperAdmin, platform } from '../lib/core/platform.js';
import { MODULES, PROFILES, LIST_KINDS } from '../lib/core/registry.js';
import { DICTS, LANG_NAMES } from '../lib/localization/index.js';
import { TIMEZONES } from '../lib/utilities/time.js';
import { stripTags } from '../lib/utilities/text.js';

export default endpoint('bootstrap', async (_, { user, lang }) => {
  const p = await platform();
  return {
    user, lang, languages: LANG_NAMES, dict: Object.fromEntries(Object.entries(DICTS[lang]).map(([k, v]) => [k, stripTags(v)])),
    modules: MODULES, profiles: Object.keys(PROFILES), lists: LIST_KINDS, timezones: Object.keys(TIMEZONES),
    communities: await communitiesOf(user.id), superAdmin: await isSuperAdmin(user.id), bot: p.bot_username,
  };
});
