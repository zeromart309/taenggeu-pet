-- TaenggeuPet Cloud Sync & Passport D1 Schema (M1-M5)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL DEFAULT 'Taenggeu',
  email TEXT UNIQUE,
  email_verified_at INTEGER,
  passport_lookup TEXT UNIQUE NOT NULL,
  passport_hash TEXT NOT NULL,
  passport_salt TEXT NOT NULL,
  share_code TEXT UNIQUE,
  share_enabled INTEGER NOT NULL DEFAULT 0,
  profile_json TEXT NOT NULL DEFAULT '{}',
  profile_updated_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  device_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'unknown',
  refresh_token_hash TEXT NOT NULL,
  last_sync_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS daily_usage (
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  date TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  key_presses INTEGER NOT NULL DEFAULT 0,
  mouse_clicks INTEGER NOT NULL DEFAULT 0,
  focus_sessions INTEGER NOT NULL DEFAULT 0,
  album_0_ms INTEGER NOT NULL DEFAULT 0,
  album_1_ms INTEGER NOT NULL DEFAULT 0,
  album_2_ms INTEGER NOT NULL DEFAULT 0,
  workshop_saves INTEGER NOT NULL DEFAULT 0,
  workshop_exports INTEGER NOT NULL DEFAULT 0,
  pet_interactions INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, device_id, date),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_daily_usage_user_date ON daily_usage(user_id, date);

CREATE TABLE IF NOT EXISTS achievements (
  user_id TEXT NOT NULL,
  achievement_id TEXT NOT NULL,
  unlocked_on TEXT NOT NULL,
  PRIMARY KEY (user_id, achievement_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS collection (
  user_id TEXT NOT NULL,
  reward_id TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'achievement',
  PRIMARY KEY (user_id, reward_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS email_codes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  user_id TEXT,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_codes_email_created ON email_codes(email, created_at DESC);

CREATE TABLE IF NOT EXISTS event_codes (
  code_hash TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  reward_id TEXT,
  achievement_id TEXT,
  max_uses INTEGER NOT NULL DEFAULT 0,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS event_redemptions (
  user_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  redeemed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, code_hash),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS telemetry_daily (
  date TEXT NOT NULL,
  app_version TEXT NOT NULL,
  os TEXT NOT NULL,
  arch TEXT NOT NULL,
  locale TEXT NOT NULL,
  active_count INTEGER NOT NULL DEFAULT 0,
  sync_enabled_count INTEGER NOT NULL DEFAULT 0,
  music_enabled_count INTEGER NOT NULL DEFAULT 0,
  global_input_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, app_version, os, arch, locale)
);
