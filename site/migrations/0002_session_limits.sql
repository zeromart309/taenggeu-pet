-- Existing prototype sessions expire on upgrade.
ALTER TABLE devices ADD COLUMN refreshed_at INTEGER NOT NULL DEFAULT 0;
CREATE TABLE request_limits (
  bucket TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
CREATE INDEX idx_limits_expiry ON request_limits(expires_at);
CREATE TRIGGER event_capacity BEFORE INSERT ON event_redemptions
WHEN EXISTS (SELECT 1 FROM event_codes WHERE code_hash = NEW.code_hash
  AND max_uses > 0 AND used_count >= max_uses)
BEGIN
  SELECT RAISE(ABORT, 'capacity');
END;
-- Prototype email records were plaintext. Require re-binding.
DELETE FROM email_codes;
UPDATE users SET email = NULL, email_verified_at = NULL WHERE email IS NOT NULL;
