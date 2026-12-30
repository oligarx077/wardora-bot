// Схема базы данных Wardora. Внешних ключей платформа не поддерживает —
// связи по chat_id / user_id / *_id обеспечивает код (lib/core/lifecycle.js).
// Все метки времени — unix-секунды (integer), как в Bot API.
import { table, integer, text, boolean, json, index, uniqueIndex, primaryKey, sql } from 'sdk/db';

const id = () => integer('id').primaryKey({ autoIncrement: true });
const chat = () => integer('chat_id').notNull();
const user = () => integer('user_id').notNull();
const created = () => integer('created_at').notNull().default(sql`(unixepoch())`);

// ── Пользователи и сообщества ────────────────────────────────────────────────
export const users = table('users', {
  id: integer('id').primaryKey(),               // Telegram User ID
  firstName: text('first_name'),
  username: text('username'),
  lang: text('lang'),                           // язык личного диалога
  panelLang: text('panel_lang'),                // язык Mini App (null = lang)
  started: boolean('started').notNull().default(false),
  notifyOptIn: boolean('notify_opt_in').notNull().default(false),
  createdAt: created(),
  updatedAt: integer('updated_at'),
}, (t) => ({ optIdx: index('idx_users_optin').on(t.notifyOptIn, t.id) }));

export const communities = table('communities', {
  chatId: integer('chat_id').primaryKey(),
  type: text('type').notNull(),                 // group | supergroup | channel
  title: text('title'),
  username: text('username'),
  isForum: boolean('is_forum').notNull().default(false),
  linkedChatId: integer('linked_chat_id'),
  ownerId: integer('owner_id'),
  status: text('status').notNull().default('active'), // active | no_rights | left | suspended
  lang: text('lang').notNull().default('uz'),
  notifyLang: text('notify_lang'),              // язык авто-уведомлений (null = lang)
  tz: text('tz').notNull().default('Asia/Tashkent'),
  logChatId: integer('log_chat_id'),
  plan: text('plan').notNull().default('free'),
  profile: text('profile'),
  botRights: json('bot_rights'),
  lockedPermissions: json('locked_permissions'),
  unlockAt: integer('unlock_at'),
  leftAt: integer('left_at'),
  createdAt: created(),
  updatedAt: integer('updated_at'),
}, (t) => ({
  statusIdx: index('idx_communities_status').on(t.status, t.leftAt),
  unlockIdx: index('idx_communities_unlock').on(t.unlockAt),
}));

// Настройки: одна строка на модуль, config хранит только отличия от умолчаний.
export const communityModules = table('community_modules', {
  chatId: chat(),
  module: text('module').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  config: json('config').notNull().default({}),
  updatedAt: integer('updated_at'),
}, (t) => ({ pk: primaryKey({ columns: [t.chatId, t.module] }) }));

export const communityAdmins = table('community_admins', {
  chatId: chat(),
  userId: user(),
  tgStatus: text('tg_status').notNull(),        // creator | administrator
  role: text('role'),                           // admin | moderator (null = admin)
  updatedAt: integer('updated_at'),
}, (t) => ({
  pk: primaryKey({ columns: [t.chatId, t.userId] }),
  userIdx: index('idx_admins_user').on(t.userId),
}));

export const knownMembers = table('known_members', {
  chatId: chat(),
  userId: user(),
  firstName: text('first_name'),
  username: text('username'),
  status: text('status').notNull().default('member'),
  joinedAt: integer('joined_at'),
  leftAt: integer('left_at'),
  lastSeen: integer('last_seen'),
  rulesAckAt: integer('rules_ack_at'),
}, (t) => ({
  pk: primaryKey({ columns: [t.chatId, t.userId] }),
  nameIdx: index('idx_members_username').on(t.chatId, t.username),
  seenIdx: index('idx_members_seen').on(t.chatId, t.lastSeen),
}));

// Доверенные, чёрный список, домены, каналы, слова: одинаковая форма → одна таблица.
export const listEntries = table('list_entries', {
  id: id(),
  chatId: chat(),
  kind: text('kind').notNull(),
  value: text('value').notNull(),
  note: text('note'),
  createdBy: integer('created_by'),
  expiresAt: integer('expires_at'),
  createdAt: created(),
}, (t) => ({ uq: uniqueIndex('uq_list_entry').on(t.chatId, t.kind, t.value) }));

// ── Модерация ────────────────────────────────────────────────────────────────
export const warnings = table('warnings', {
  id: id(),
  chatId: chat(),
  userId: user(),
  reason: text('reason'),
  issuedBy: integer('issued_by'),               // null = автоматика
  sourceKey: text('source_key').unique(),       // одно нарушение = одно предупреждение
  expiresAt: integer('expires_at'),
  revokedAt: integer('revoked_at'),
  createdAt: created(),
}, (t) => ({ activeIdx: index('idx_warn_active').on(t.chatId, t.userId, t.revokedAt) }));

export const restrictions = table('restrictions', {
  id: id(),
  chatId: chat(),
  userId: user(),
  kind: text('kind').notNull(),                 // mute | ban
  source: text('source').notNull(),             // manual | auto | captcha | raid | external
  until: integer('until'),                      // null = бессрочно
  issuedBy: integer('issued_by'),
  reason: text('reason'),
  previous: json('previous'),
  active: boolean('active').notNull().default(true),
  createdAt: created(),
}, (t) => ({
  chatIdx: index('idx_restr_chat').on(t.chatId, t.active, t.userId),
  untilIdx: index('idx_restr_until').on(t.active, t.until),
}));

export const captchaSessions = table('captcha_sessions', {
  id: id(),
  chatId: chat(),
  userId: user(),
  scope: text('scope').notNull(),               // join | request
  answer: integer('answer').notNull(),
  attempts: integer('attempts').notNull().default(0),
  messageChatId: integer('message_chat_id'),
  messageId: integer('message_id'),
  restrictUntil: integer('restrict_until'),
  status: text('status').notNull().default('pending'), // pending | passed | failed | cancelled
  expiresAt: integer('expires_at').notNull(),
  createdAt: created(),
}, (t) => ({
  dueIdx: index('idx_captcha_due').on(t.status, t.expiresAt),
  userIdx: index('idx_captcha_user').on(t.chatId, t.userId),
}));

export const reports = table('reports', {
  id: id(),
  chatId: chat(),
  messageId: integer('message_id').notNull(),
  reporterId: integer('reporter_id').notNull(),
  targetId: integer('target_id'),
  category: text('category'),
  status: text('status').notNull().default('draft'), // draft | open | in_review | resolved | dismissed
  handledBy: integer('handled_by'),
  action: text('action'),
  handledAt: integer('handled_at'),
  createdAt: created(),
}, (t) => ({
  uq: uniqueIndex('uq_report').on(t.chatId, t.messageId, t.reporterId),
  statusIdx: index('idx_reports_status').on(t.chatId, t.status, t.createdAt),
  reporterIdx: index('idx_reports_reporter').on(t.chatId, t.reporterId, t.createdAt),
}));

// Служебный индекс сообщений за 48 ч: только идентификаторы и тип, без текста.
export const messageIndex = table('message_index', {
  chatId: chat(),
  messageId: integer('message_id').notNull(),
  userId: integer('user_id'),
  kind: text('kind').notNull(),
  hasLink: boolean('has_link').notNull().default(false),
  isForward: boolean('is_forward').notNull().default(false),
  createdAt: created(),
}, (t) => ({
  pk: primaryKey({ columns: [t.chatId, t.messageId] }),
  userIdx: index('idx_msgidx_user').on(t.chatId, t.userId, t.createdAt),
  ageIdx: index('idx_msgidx_age').on(t.createdAt),
}));

export const deleteQueue = table('delete_queue', {
  chatId: chat(),
  messageId: integer('message_id').notNull(),
  dueAt: integer('due_at').notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.chatId, t.messageId] }),
  dueIdx: index('idx_delq_due').on(t.dueAt),
}));

// ── Контент ──────────────────────────────────────────────────────────────────
export const autoResponses = table('auto_responses', {
  id: id(),
  chatId: chat(),
  trigger: text('trigger').notNull(),           // exact | contains | prefix | command | button
  pattern: text('pattern').notNull(),
  text: text('text'),
  media: json('media'),                         // { kind, file_id }
  buttons: text('buttons'),
  cooldown: integer('cooldown').notNull().default(10),
  deleteAfter: integer('delete_after').notNull().default(0),
  hourFrom: integer('hour_from'),
  hourTo: integer('hour_to'),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: created(),
}, (t) => ({ uq: uniqueIndex('uq_response').on(t.chatId, t.trigger, t.pattern) }));

export const posts = table('scheduled_posts', {
  id: id(),
  ownerId: integer('owner_id').notNull(),
  text: text('text'),
  buttons: text('buttons'),
  status: text('status').notNull().default('draft'), // draft | scheduled | done | cancelled
  runAt: integer('run_at'),
  repeat: text('repeat').notNull().default('none'),  // none | daily | weekly | monthly
  tz: text('tz').notNull().default('Asia/Tashkent'),
  pin: boolean('pin').notNull().default(false),
  silent: boolean('silent').notNull().default(false),
  sign: boolean('sign').notNull().default(true),
  deleteAfter: integer('delete_after').notNull().default(0), // часы, максимум 47
  createdAt: created(),
  updatedAt: integer('updated_at'),
}, (t) => ({
  dueIdx: index('idx_posts_due').on(t.status, t.runAt),
  ownerIdx: index('idx_posts_owner').on(t.ownerId, t.status),
}));

export const postMedia = table('post_media', {
  id: id(),
  postId: integer('post_id').notNull(),
  kind: text('kind').notNull(),
  fileId: text('file_id').notNull(),
  position: integer('position').notNull().default(0),
}, (t) => ({ postIdx: index('idx_post_media').on(t.postId, t.position) }));

export const postTargets = table('post_targets', {
  postId: integer('post_id').notNull(),
  chatId: chat(),
}, (t) => ({
  pk: primaryKey({ columns: [t.postId, t.chatId] }),
  chatIdx: index('idx_post_targets_chat').on(t.chatId),
}));

// (post, chat, slot) уникальны: повторный запуск задачи не создаст вторую публикацию.
export const publicationHistory = table('publication_history', {
  id: id(),
  postId: integer('post_id').notNull(),
  chatId: chat(),
  slot: integer('slot').notNull(),
  status: text('status').notNull(),             // sending | published | failed | retry | unknown | deleted
  messageIds: json('message_ids'),
  attempts: integer('attempts').notNull().default(1),
  error: text('error'),
  deleteAt: integer('delete_at'),
  createdAt: created(),
}, (t) => ({
  uq: uniqueIndex('uq_publication').on(t.postId, t.chatId, t.slot),
  chatIdx: index('idx_pub_chat').on(t.chatId, t.createdAt),
  statusIdx: index('idx_pub_status').on(t.status, t.createdAt),
}));

export const mediaFiles = table('media_files', {
  id: id(),
  userId: user(),
  fileId: text('file_id').notNull(),
  fileUniqueId: text('file_unique_id').notNull(),
  kind: text('kind').notNull(),
  name: text('name'),
  mime: text('mime'),
  size: integer('size'),
  createdAt: created(),
}, (t) => ({ uq: uniqueIndex('uq_media').on(t.userId, t.fileUniqueId) }));

export const bookmarks = table('bookmarks', {
  id: id(),
  userId: user(),
  url: text('url').notNull(),
  platform: text('platform').notNull(),
  createdAt: created(),
}, (t) => ({ uq: uniqueIndex('uq_bookmark').on(t.userId, t.url) }));

// ── Статистика (дни и часы — в часовом поясе сообщества) ─────────────────────
export const statisticsHourly = table('statistics_hourly', {
  chatId: chat(),
  day: text('day').notNull(),                   // YYYY-MM-DD
  hour: integer('hour').notNull(),
  messages: integer('messages').notNull().default(0),
}, (t) => ({ pk: primaryKey({ columns: [t.chatId, t.day, t.hour] }) }));

export const statisticsDaily = table('statistics_daily', {
  chatId: chat(),
  day: text('day').notNull(),
  metric: text('metric').notNull(),
  value: integer('value').notNull().default(0),
}, (t) => ({ pk: primaryKey({ columns: [t.chatId, t.day, t.metric] }) }));

export const memberActivity = table('member_activity', {
  chatId: chat(),
  day: text('day').notNull(),
  userId: user(),
  messages: integer('messages').notNull().default(0),
}, (t) => ({ pk: primaryKey({ columns: [t.chatId, t.day, t.userId] }) }));

// ── Служебные ────────────────────────────────────────────────────────────────
export const auditLogs = table('audit_logs', {
  id: id(),
  chatId: chat(),
  actorId: integer('actor_id'),                 // null = автоматика
  op: text('op').notNull(),
  target: text('target'),
  reason: text('reason'),
  result: text('result').notNull().default('ok'),
  createdAt: created(),
}, (t) => ({
  chatIdx: index('idx_audit_chat').on(t.chatId, t.id),
  ageIdx: index('idx_audit_age').on(t.createdAt),
}));

export const processedEvents = table('processed_events', {
  key: text('key').primaryKey(),
  createdAt: created(),
}, (t) => ({ ageIdx: index('idx_events_age').on(t.createdAt) }));

export const dialogs = table('dialogs', {
  userId: integer('user_id').primaryKey(),
  state: json('state').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

export const errorLogs = table('error_logs', {
  id: id(),
  place: text('place').notNull(),
  code: text('code'),
  message: text('message'),
  chatId: integer('chat_id'),
  createdAt: created(),
}, (t) => ({ ageIdx: index('idx_errors_age').on(t.createdAt) }));

export const platformSettings = table('platform_settings', {
  key: text('key').primaryKey(),
  value: json('value').notNull(),
  updatedAt: integer('updated_at'),
});
