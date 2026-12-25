-- Legacy recovery itself wrote email_verified_at. Preserve that history but
-- never infer ownership from it, even when the timestamp is non-null.
ALTER TABLE users ADD COLUMN email_verification_source TEXT
  CHECK (email_verification_source IN ('confirm', 'correct'));
