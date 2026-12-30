// Единый реестр модулей. Из него строятся: настройки по умолчанию, проверка
// значений, inline-меню бота и формы Mini App. Новый модуль = новая запись здесь
// + тексты в словарях (m.<id>, f.<id>.<поле>) + код, читающий его config.
const bool = (key, def = false) => ({ key, type: 'bool', def });
const int = (key, def, min, max, unit) => ({ key, type: 'int', def, min, max, unit });
const select = (key, def, options) => ({ key, type: 'select', def, options });
const multi = (key, def, options) => ({ key, type: 'multi', def, options });
const text = (key, max = 3500, def = '') => ({ key, type: 'text', def, max });
const buttons = (key) => ({ key, type: 'buttons', def: '', max: 1500 });
const media = (key) => ({ key, type: 'media', def: null });
const weight = (key, def) => ({ key, type: 'int', def, min: 0, max: 100, group: 'weights' });

export const CONTENT_TYPES = ['text', 'photo', 'video', 'audio', 'voice', 'video_note', 'document',
  'animation', 'sticker', 'poll', 'contact', 'location', 'link', 'forward', 'channel', 'inline_bot'];

const GROUPS = ['group', 'supergroup'];
const ALL = ['group', 'supergroup', 'channel'];

export const MODULES = [
  { id: 'moderation', icon: '🛡', chats: GROUPS, core: true, enabled: true, needs: ['can_delete_messages', 'can_restrict_members'], fields: [
    bool('observe'), int('t_log', 30, 1, 100), int('t_delete', 60, 1, 100), int('t_restrict', 80, 1, 100),
    select('restrict_action', 'mute', ['mute', 'kick', 'ban']), int('restrict_minutes', 60, 1, 527040, 'm'),
    int('warn_limit', 3, 1, 20), select('warn_action', 'mute', ['mute', 'kick', 'ban', 'none']),
    int('warn_minutes', 1440, 1, 527040, 'm'), int('warn_ttl_days', 30, 0, 365, 'd'),
    int('mute_default', 60, 1, 527040, 'm'), bool('exempt_admins', true),
    bool('notify', true), int('notify_delete', 60, 0, 86400, 's')] },
  { id: 'cleaner', icon: '🧹', chats: GROUPS, needs: ['can_delete_messages'], fields: [
    bool('join', true), bool('leave', true), bool('added', true), bool('kicked', true), bool('title'), bool('photo'),
    bool('photo_deleted'), bool('pinned'), bool('timer'), bool('video_chat', true), bool('topics'), bool('boost'), bool('other'),
    int('delay', 0, 0, 86400, 's'), bool('commands', true), int('replies_delete', 120, 0, 86400, 's')] },
  { id: 'antispam', icon: '🚫', chats: GROUPS, needs: ['can_delete_messages'], fields: [
    bool('check_edits', true), int('max_mentions', 5, 1, 50), int('dup_count', 3, 2, 20), int('dup_minutes', 10, 1, 1440, 'm'), int('mass_users', 3, 2, 50),
    weight('w_hidden_link', 35), weight('w_invite', 40), weight('w_shortener', 25), weight('w_blocked_domain', 85), weight('w_mentions', 40),
    weight('w_invisible', 30), weight('w_homoglyph', 35), weight('w_symbols', 20), weight('w_keyword', 65),
    weight('w_dup', 45), weight('w_mass', 65), weight('w_media', 45), weight('w_newcomer', 20)] },
  { id: 'antiads', icon: '📵', chats: GROUPS, needs: ['can_delete_messages'], fields: [
    bool('allow_tme'), bool('allow_bots'), bool('allow_forwards'), bool('block_links'),
    weight('w_fwd_channel', 60), weight('w_tme', 60), weight('w_bot', 50), weight('w_sender_chat', 60), weight('w_link', 60),
    weight('w_commercial', 35), weight('w_referral', 50), weight('w_gambling', 75), weight('w_finance', 60), weight('w_contacts', 35), weight('w_word', 65)] },
  { id: 'antiflood', icon: '🌊', chats: GROUPS, needs: ['can_delete_messages', 'can_restrict_members'], fields: [
    int('window', 10, 3, 300, 's'), int('messages', 7, 2, 100), int('same', 3, 2, 50), int('sticker', 4, 1, 50), int('animation', 4, 1, 50),
    int('media', 8, 1, 50), int('voice', 4, 1, 50), int('mentions', 10, 1, 100), int('links', 4, 1, 50),
    int('strike_hours', 24, 1, 720, 'h'), int('mute_1', 10, 1, 527040, 'm'), int('mute_2', 120, 1, 527040, 'm'),
    bool('ban_enabled'), int('ban_after', 5, 5, 50)] },
  { id: 'antiraid', icon: '🚨', chats: GROUPS, needs: ['can_restrict_members'], fields: [
    int('window', 60, 10, 600, 's'), int('joins', 10, 3, 500), int('duration', 15, 1, 1440, 'm'),
    select('action', 'mute', ['mute', 'kick']), int('mute_minutes', 60, 1, 527040, 'm'), int('newbie_mute', 0, 0, 527040, 'm'), bool('notify', true)] },
  { id: 'captcha', icon: '🧩', chats: ['supergroup'], needs: ['can_restrict_members', 'can_delete_messages'], fields: [
    select('kind', 'button', ['button', 'math', 'symbol']), int('timeout', 120, 30, 3600, 's'), int('attempts', 3, 1, 10),
    select('fail_action', 'kick', ['kick', 'ban', 'keep'])] },
  { id: 'joinreq', icon: '🚪', chats: ALL, needs: ['can_invite_users'], fields: [
    select('mode', 'manual', ['manual', 'auto', 'captcha']), bool('notify', true)] },
  { id: 'content', icon: '🎛', chats: GROUPS, needs: ['can_delete_messages'], fields: [
    ...CONTENT_TYPES.map((k) => ({ ...bool(`allow_${k}`, true), label: `ct.${k}`, group: 'allow' })), bool('warn'),
    int('newbie_hours', 0, 0, 8760, 'h'), multi('newbie_block', ['link', 'forward', 'photo', 'video', 'document', 'inline_bot'], CONTENT_TYPES)] },
  { id: 'welcome', icon: '👋', chats: GROUPS, needs: [], fields: [
    text('text'), media('media'), buttons('buttons'), bool('rules_button', true), int('delete_after', 300, 0, 169200, 's'),
    bool('farewell'), text('farewell_text')] },
  { id: 'rules', icon: '📜', chats: GROUPS, needs: [], fields: [text('text'), bool('ack', true)] },
  { id: 'responses', icon: '💬', chats: GROUPS, needs: [], fields: [
    int('min_interval', 3, 0, 3600, 's'), int('user_limit', 5, 1, 100)] },
  { id: 'reports', icon: '⚑', chats: GROUPS, needs: [], enabled: true, fields: [
    int('per_day', 5, 1, 100), int('dismiss_block', 3, 1, 50), bool('notify_admins', true)] },
  { id: 'publishing', icon: '🗓', chats: ALL, needs: [], enabled: true, fields: [text('signature', 300), bool('sign')] },
  { id: 'channel', icon: '📣', chats: ['channel'], needs: ['can_edit_messages'], fields: [
    bool('auto_sign'), text('signature', 300), bool('log_edits', true), bool('word_alert')] },
  { id: 'analytics', icon: '📊', chats: ALL, needs: [], enabled: true, fields: [
    bool('daily'), bool('weekly'), bool('monthly'), int('hour', 9, 0, 23)] },
  { id: 'audit', icon: '🧾', chats: ALL, needs: [], core: true, enabled: true, fields: [int('retention_days', 90, 7, 365, 'd')] },
  { id: 'media', icon: '🎞', chats: [], scope: 'user', needs: [], enabled: true, fields: [] },
];

const byId = new Map(MODULES.map((m) => [m.id, m]));
export const moduleById = (id) => byId.get(id) ?? null;
export const modulesFor = (type) => MODULES.filter((m) => m.chats.includes(type));
export const fieldOf = (mod, key) => moduleById(mod)?.fields.find((f) => f.key === key) ?? null;
export const defaultsOf = (id) => Object.fromEntries((moduleById(id)?.fields ?? []).map((f) => [f.key, f.def]));

export const LIST_KINDS = ['trusted_user', 'blocked_user', 'allow_domain', 'block_domain', 'allow_channel', 'keyword', 'ad_word', 'ad_permit'];

/** Приводит значение поля к допустимому. undefined — значение недопустимо. */
export function coerce(field, value) {
  switch (field.type) {
    case 'bool': return typeof value === 'boolean' ? value : undefined;
    case 'int': {
      const n = typeof value === 'string' && value.trim() ? Number(value) : value;
      return Number.isInteger(n) && n >= field.min && n <= field.max ? n : undefined;
    }
    case 'select': return field.options.includes(value) ? value : undefined;
    case 'multi': return Array.isArray(value) && value.every((v) => field.options.includes(v)) ? [...new Set(value)] : undefined;
    case 'text': case 'buttons': return typeof value === 'string' && value.length <= field.max ? value : undefined;
    case 'media':
      if (value === null) return null;
      return value && ['photo', 'video', 'animation'].includes(value.kind) && typeof value.file_id === 'string' && value.file_id.length < 300
        ? { kind: value.kind, file_id: value.file_id } : undefined;
    default: return undefined;
  }
}

// Профили защиты: какие модули включить и какие значения изменить.
export const PROFILES = {
  minimal: { on: ['cleaner', 'antispam'], off: ['antiads', 'antiflood', 'antiraid', 'captcha', 'content'],
    config: { moderation: { observe: false, t_delete: 80, t_restrict: 100 } } },
  standard: { on: ['cleaner', 'antispam', 'antiads', 'antiflood', 'antiraid', 'welcome', 'rules'], off: ['captcha', 'content'],
    config: { moderation: { observe: false, t_delete: 60, t_restrict: 80 } } },
  strict: { on: ['cleaner', 'antispam', 'antiads', 'antiflood', 'antiraid', 'captcha', 'content', 'welcome', 'rules'], off: [],
    config: {
      moderation: { observe: false, t_delete: 50, t_restrict: 70, warn_limit: 2, restrict_minutes: 1440 },
      antiads: { block_links: true }, antiflood: { messages: 5, same: 2 }, content: { newbie_hours: 24 },
    } },
  custom: { on: [], off: [], config: { moderation: { observe: true } } },
};

// Тарифы: механизм лимитов работает, но на первом этапе значения одинаковы и цен нет.
const LIMITS = { communities: 50, posts: 200, responses: 100, list: 500, media: 500, bookmarks: 500 };
export const PLANS = {
  free: { modules: '*', limits: LIMITS },
  pro: { modules: '*', limits: LIMITS },
  business: { modules: '*', limits: LIMITS },
};
export const planAllows = (plan, mod) => { const p = PLANS[plan] ?? PLANS.free; return p.modules === '*' || p.modules.includes(mod); };
export const limitOf = (plan, key) => (PLANS[plan] ?? PLANS.free).limits[key];
