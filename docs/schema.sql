-- Справочно: структура, которую создаёт `npx tgcloud migrate` по tgcloud/schema.js.
-- Выполнять вручную не нужно.

CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, actor_id INTEGER, op TEXT NOT NULL, target TEXT, reason TEXT, result TEXT NOT NULL DEFAULT 'ok', created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE INDEX idx_audit_chat ON audit_logs (chat_id, id);

CREATE INDEX idx_audit_age ON audit_logs (created_at);

CREATE TABLE auto_responses (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, trigger TEXT NOT NULL, pattern TEXT NOT NULL, text TEXT, media TEXT, buttons TEXT, cooldown INTEGER NOT NULL DEFAULT 10, delete_after INTEGER NOT NULL DEFAULT 0, hour_from INTEGER, hour_to INTEGER, enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE UNIQUE INDEX uq_response ON auto_responses (chat_id, trigger, pattern);

CREATE TABLE bookmarks (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, url TEXT NOT NULL, platform TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE UNIQUE INDEX uq_bookmark ON bookmarks (user_id, url);

CREATE TABLE captcha_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, user_id INTEGER NOT NULL, scope TEXT NOT NULL, answer INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, message_chat_id INTEGER, message_id INTEGER, restrict_until INTEGER, status TEXT NOT NULL DEFAULT 'pending', expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE INDEX idx_captcha_due ON captcha_sessions (status, expires_at);

CREATE INDEX idx_captcha_user ON captcha_sessions (chat_id, user_id);

CREATE TABLE communities (chat_id INTEGER PRIMARY KEY, type TEXT NOT NULL, title TEXT, username TEXT, is_forum INTEGER NOT NULL DEFAULT 0, linked_chat_id INTEGER, owner_id INTEGER, status TEXT NOT NULL DEFAULT 'active', lang TEXT NOT NULL DEFAULT 'uz', notify_lang TEXT, tz TEXT NOT NULL DEFAULT 'Asia/Tashkent', log_chat_id INTEGER, plan TEXT NOT NULL DEFAULT 'free', profile TEXT, bot_rights TEXT, locked_permissions TEXT, unlock_at INTEGER, left_at INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER);

CREATE INDEX idx_communities_status ON communities (status, left_at);

CREATE INDEX idx_communities_unlock ON communities (unlock_at);

CREATE TABLE community_admins (chat_id INTEGER NOT NULL, user_id INTEGER NOT NULL, tg_status TEXT NOT NULL, role TEXT, updated_at INTEGER, PRIMARY KEY (chat_id, user_id));

CREATE INDEX idx_admins_user ON community_admins (user_id);

CREATE TABLE community_modules (chat_id INTEGER NOT NULL, module TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, config TEXT NOT NULL DEFAULT '{}', updated_at INTEGER, PRIMARY KEY (chat_id, module));

CREATE TABLE delete_queue (chat_id INTEGER NOT NULL, message_id INTEGER NOT NULL, due_at INTEGER NOT NULL, PRIMARY KEY (chat_id, message_id));

CREATE INDEX idx_delq_due ON delete_queue (due_at);

CREATE TABLE dialogs (user_id INTEGER PRIMARY KEY, state TEXT NOT NULL, expires_at INTEGER NOT NULL);

CREATE TABLE error_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, place TEXT NOT NULL, code TEXT, message TEXT, chat_id INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE INDEX idx_errors_age ON error_logs (created_at);

CREATE TABLE known_members (chat_id INTEGER NOT NULL, user_id INTEGER NOT NULL, first_name TEXT, username TEXT, status TEXT NOT NULL DEFAULT 'member', joined_at INTEGER, left_at INTEGER, last_seen INTEGER, rules_ack_at INTEGER, PRIMARY KEY (chat_id, user_id));

CREATE INDEX idx_members_username ON known_members (chat_id, username);

CREATE INDEX idx_members_seen ON known_members (chat_id, last_seen);

CREATE TABLE list_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, note TEXT, created_by INTEGER, expires_at INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE UNIQUE INDEX uq_list_entry ON list_entries (chat_id, kind, value);

CREATE TABLE media_files (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, file_id TEXT NOT NULL, file_unique_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT, mime TEXT, size INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE UNIQUE INDEX uq_media ON media_files (user_id, file_unique_id);

CREATE TABLE member_activity (chat_id INTEGER NOT NULL, day TEXT NOT NULL, user_id INTEGER NOT NULL, messages INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat_id, day, user_id));

CREATE TABLE message_index (chat_id INTEGER NOT NULL, message_id INTEGER NOT NULL, user_id INTEGER, kind TEXT NOT NULL, has_link INTEGER NOT NULL DEFAULT 0, is_forward INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY (chat_id, message_id));

CREATE INDEX idx_msgidx_user ON message_index (chat_id, user_id, created_at);

CREATE INDEX idx_msgidx_age ON message_index (created_at);

CREATE TABLE platform_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER);

CREATE TABLE post_media (id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL, kind TEXT NOT NULL, file_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0);

CREATE INDEX idx_post_media ON post_media (post_id, position);

CREATE TABLE post_targets (post_id INTEGER NOT NULL, chat_id INTEGER NOT NULL, PRIMARY KEY (post_id, chat_id));

CREATE INDEX idx_post_targets_chat ON post_targets (chat_id);

CREATE TABLE processed_events (key TEXT PRIMARY KEY, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE INDEX idx_events_age ON processed_events (created_at);

CREATE TABLE publication_history (id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL, chat_id INTEGER NOT NULL, slot INTEGER NOT NULL, status TEXT NOT NULL, message_ids TEXT, attempts INTEGER NOT NULL DEFAULT 1, error TEXT, delete_at INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE UNIQUE INDEX uq_publication ON publication_history (post_id, chat_id, slot);

CREATE INDEX idx_pub_chat ON publication_history (chat_id, created_at);

CREATE INDEX idx_pub_status ON publication_history (status, created_at);

CREATE TABLE reports (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, message_id INTEGER NOT NULL, reporter_id INTEGER NOT NULL, target_id INTEGER, category TEXT, status TEXT NOT NULL DEFAULT 'draft', handled_by INTEGER, action TEXT, handled_at INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE UNIQUE INDEX uq_report ON reports (chat_id, message_id, reporter_id);

CREATE INDEX idx_reports_status ON reports (chat_id, status, created_at);

CREATE INDEX idx_reports_reporter ON reports (chat_id, reporter_id, created_at);

CREATE TABLE restrictions (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, user_id INTEGER NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL, until INTEGER, issued_by INTEGER, reason TEXT, previous TEXT, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE INDEX idx_restr_chat ON restrictions (chat_id, active, user_id);

CREATE INDEX idx_restr_until ON restrictions (active, until);

CREATE TABLE scheduled_posts (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL, text TEXT, buttons TEXT, status TEXT NOT NULL DEFAULT 'draft', run_at INTEGER, repeat TEXT NOT NULL DEFAULT 'none', tz TEXT NOT NULL DEFAULT 'Asia/Tashkent', pin INTEGER NOT NULL DEFAULT 0, silent INTEGER NOT NULL DEFAULT 0, sign INTEGER NOT NULL DEFAULT 1, delete_after INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER);

CREATE INDEX idx_posts_due ON scheduled_posts (status, run_at);

CREATE INDEX idx_posts_owner ON scheduled_posts (owner_id, status);

CREATE TABLE statistics_daily (chat_id INTEGER NOT NULL, day TEXT NOT NULL, metric TEXT NOT NULL, value INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat_id, day, metric));

CREATE TABLE statistics_hourly (chat_id INTEGER NOT NULL, day TEXT NOT NULL, hour INTEGER NOT NULL, messages INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat_id, day, hour));

CREATE TABLE users (id INTEGER PRIMARY KEY, first_name TEXT, username TEXT, lang TEXT, panel_lang TEXT, started INTEGER NOT NULL DEFAULT 0, notify_opt_in INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER);

CREATE INDEX idx_users_optin ON users (notify_opt_in, id);

CREATE TABLE warnings (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, user_id INTEGER NOT NULL, reason TEXT, issued_by INTEGER, source_key TEXT UNIQUE, expires_at INTEGER, revoked_at INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()));

CREATE INDEX idx_warn_active ON warnings (chat_id, user_id, revoked_at);

