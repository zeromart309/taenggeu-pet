-- Feedback is independent of Passport. No account, raw IP, or challenge token is stored here.
CREATE TABLE feedback (
  id TEXT PRIMARY KEY NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('issue','suggestion','other')),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
  email TEXT CHECK (length(email) <= 254),
  locale TEXT NOT NULL CHECK (locale IN ('zh-CN','en','ko','ja')),
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  notification TEXT NOT NULL DEFAULT 'pending' CHECK (notification IN ('pending','sent','failed','unconfigured'))
);
CREATE INDEX feedback_inbox ON feedback(status, created_at DESC);
