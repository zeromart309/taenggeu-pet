import {
  bytesToHex,
  configureCors,
  generatePassportCode,
  generateRefreshToken,
  handleError,
  hashPassportCode,
  json,
  limit,
  optionsResponse,
  passportLookupHex,
  randomBytes,
  readJson,
  requireDb,
  sanitizeDeviceId,
  sha256Hex,
  signAccessToken,
} from '../../_lib/cloud.js';
import { normalizeEmail } from '../../_lib/registration.js';

export function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

/**
 * Step 2 of recovery: verify the mailed 6-digit code and re-issue the passport.
 *
 * The whole mutation is one D1 batch:
 *   1. consume the newest unexpired `recover` code for this email. If the hash
 *      matches, marked consumed (with `user_id` stamped); a wrong hash only bumps
 *      `attempts` (5 failures kill the code). A row is only consumed once, so a
 *      duplicate concurrent request loses the race and gets 401.
 *   2. rotate users.passport_lookup/hash/salt, guarded by "code row for this user
 *      is consumed" — the old passport code stops working immediately.
 *   3. delete every device of the user guarded by the new passport_lookup.
 *   4. insert/refresh the caller's device with a fresh refresh token.
 * Every guard references the same new `passport_lookup`, so either the whole
 * rotation wins or nothing changes.
 */
export async function onRequestPost({ request, env }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    const body = await readJson(request, 8 * 1024);
    const address = normalizeEmail(body.email);
    const email = await passportLookupHex('email:' + address, env);
    const deviceId = sanitizeDeviceId(body.deviceId);
    const deviceName = String(body.deviceName || '')
      .trim()
      .slice(0, 48);
    const platform = String(body.platform || 'unknown')
      .trim()
      .slice(0, 24);
    await limit(request, env, 'recover-ip', 10);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!/^\d{6}$/.test(code)) return json({ error: 'Verification required' }, 422, request);

    const codeHash = await passportLookupHex('recover:' + email + ':' + code, env);
    const now = Date.now();
    const user = await db
      .prepare('SELECT id, nickname FROM users WHERE email=?1')
      .bind(email)
      .first();
    if (!user) return json({ error: 'Invalid or expired code' }, 401, request);

    const nextCode = generatePassportCode();
    const salt = bytesToHex(randomBytes(16));
    const lookup = await passportLookupHex(nextCode, env);
    const hash = await hashPassportCode(nextCode, salt);
    const refreshToken = generateRefreshToken();
    const refreshHash = await sha256Hex(refreshToken);
    const accessToken = await signAccessToken({ sub: user.id, did: deviceId, sid: refreshHash }, env);

    const [consumed, rotated, , inserted] = await db.batch([
      db
        .prepare(
          `UPDATE email_codes SET attempts=attempts+1,
             consumed_at=CASE WHEN code_hash=?1 THEN ?2 END,
             user_id=CASE WHEN code_hash=?1 THEN ?3 END
           WHERE email=?4 AND purpose='recover' AND consumed_at IS NULL AND expires_at>?2
             AND attempts<5`,
        )
        .bind(codeHash, now, user.id, email),
      db
        .prepare(
          `UPDATE users SET passport_lookup=?2, passport_hash=?3, passport_salt=?4, updated_at=?5
           WHERE id=?1 AND EXISTS(SELECT 1 FROM email_codes
             WHERE email=?6 AND purpose='recover' AND consumed_at=?5 AND user_id=?1)`,
        )
        .bind(user.id, lookup, hash, salt, now, email),
      db
        .prepare(
          `DELETE FROM devices WHERE user_id=?1 AND EXISTS(SELECT 1 FROM users WHERE id=?1 AND passport_lookup=?2)`,
        )
        .bind(user.id, lookup),
      db
        .prepare(
          `INSERT INTO devices (id, user_id, device_name, platform, refresh_token_hash, last_sync_at, created_at, refreshed_at)
           SELECT ?1, ?2, ?3, ?4, ?5, 0, ?6, ?6 FROM users WHERE id=?2 AND passport_lookup=?7
           ON CONFLICT(user_id, id) DO UPDATE SET
             device_name=excluded.device_name, platform=excluded.platform,
             refreshed_at=excluded.refreshed_at, refresh_token_hash=excluded.refresh_token_hash`,
        )
        .bind(deviceId, user.id, deviceName, platform, refreshHash, now, lookup),
    ]);

    if (!consumed.meta.changes || !rotated.meta.changes || !inserted.meta.changes)
      return json({ error: 'Invalid or expired code' }, 401, request);
    return json(
      {
        userId: user.id,
        nickname: user.nickname,
        passportCode: nextCode,
        accessToken,
        refreshToken,
      },
      200,
      request,
    );
  } catch (error) {
    return handleError(error, request);
  }
}
