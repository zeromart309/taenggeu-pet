import {
  bytesToHex,
  generatePassportCode,
  generateRefreshToken,
  hashPassportCode,
  passportLookupHex,
  randomBytes,
  randomId,
  sha256Hex,
  signAccessToken,
} from './cloud.js';
import { emailCodeHash } from './otp.js';

// Codes belong to a single owner and credential generation, even if an address
// is later released and registered again or delivery finishes after a rotation.
export const codeScope = (user) => user.id + ':' + user.passport_lookup;

// Version the recovery domain so pre-upgrade codes stay invalid even after
// confirmation with the same address and unchanged passport.
export const recoveryScope = (user) => 'trusted-v1:' + codeScope(user);
export const trustedEmail = "email_verified_at IS NOT NULL AND email_verification_source IN ('confirm','correct')";

export async function confirmEmail(env, user, email, code, deviceId, sid) {
  const hash = await emailCodeHash('confirm', email, code, env, codeScope(user));
  const marker = randomId('used_');
  const now = Date.now();
  const [, updated] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE email_codes SET attempts=attempts+1,
         id=CASE WHEN code_hash=?1 THEN ?2 ELSE id END,
         consumed_at=CASE WHEN code_hash=?1 THEN ?3 END,
         user_id=CASE WHEN code_hash=?1 THEN ?4 END
       WHERE email=?5 AND purpose='confirm' AND consumed_at IS NULL AND expires_at>?3 AND attempts<5
         AND EXISTS(SELECT 1 FROM users WHERE id=?4 AND email=?5 AND passport_lookup=?6)
         AND EXISTS(SELECT 1 FROM devices WHERE user_id=?4 AND id=?7 AND refresh_token_hash=?8)`
    ).bind(hash, marker, now, user.id, email, user.passport_lookup, deviceId, sid),
    env.DB.prepare(
      `UPDATE users SET email_verified_at=?1, email_verification_source='confirm', updated_at=?1
       WHERE id=?2 AND EXISTS(SELECT 1 FROM email_codes WHERE id=?3 AND user_id=?2)`
    ).bind(now, user.id, marker),
  ]);
  return !!updated.meta.changes;
}

export async function reissue(env, user, email, code, device, session = null) {
  const purpose = session ? 'correct' : 'recover';
  const codeHash = await emailCodeHash(purpose, email, code, env, session ? codeScope(user) : recoveryScope(user));
  const now = Date.now();
  const passportCode = generatePassportCode();
  const salt = bytesToHex(randomBytes(16));
  const lookup = await passportLookupHex(passportCode, env);
  const hash = await hashPassportCode(passportCode, salt);
  const refreshToken = generateRefreshToken();
  const refreshHash = await sha256Hex(refreshToken);
  const accessToken = await signAccessToken({ sub: user.id, did: device.id, sid: refreshHash }, env);
  const marker = randomId('used_');
  const sql = (query, ...args) => env.DB.prepare(query).bind(...args);
  // The successful consumer replaces the code row's primary key. A timestamp
  // cannot distinguish simultaneous requests. D1 executes this batch atomically.
  const won = 'EXISTS(SELECT 1 FROM email_codes WHERE id=?1 AND user_id=?2)';
  const [consumed, rotated, , , inserted] = await env.DB.batch([
    sql(
      `UPDATE email_codes SET attempts=attempts+1,
           id=CASE WHEN code_hash=?1 THEN ?2 ELSE id END,
           consumed_at=CASE WHEN code_hash=?1 THEN ?3 END,
           user_id=CASE WHEN code_hash=?1 THEN ?4 END
         WHERE email=?5 AND purpose=?6 AND consumed_at IS NULL AND expires_at>?3 AND attempts<5
         AND EXISTS(SELECT 1 FROM users WHERE id=?4 AND passport_lookup=?7 AND email IS ?8
                    AND (?6='correct' OR (${trustedEmail})))
         AND ((?6='recover' AND ?8=?5) OR
              (?6='correct' AND EXISTS(SELECT 1 FROM devices WHERE user_id=?4 AND id=?9 AND refresh_token_hash=?10)
               AND NOT EXISTS(SELECT 1 FROM users WHERE email=?5)))`,
      codeHash,
      marker,
      now,
      user.id,
      email,
      purpose,
      user.passport_lookup,
      user.email,
      device.id,
      session,
    ),
    sql(
      `UPDATE users SET passport_lookup=?3, passport_hash=?4, passport_salt=?5,
           updated_at=?6, email=?7,
           email_verified_at=CASE WHEN ?8='correct' THEN ?6 ELSE email_verified_at END,
           email_verification_source=CASE WHEN ?8='correct' THEN 'correct' ELSE email_verification_source END
         WHERE id=?2 AND ${won}`,
      marker,
      user.id,
      lookup,
      hash,
      salt,
      now,
      email,
      purpose,
    ),
    sql(
      `DELETE FROM email_codes WHERE email IN (?3,?4) AND purpose='recover' AND consumed_at IS NULL
         AND ${won}`,
      marker,
      user.id,
      user.email,
      email,
    ),
    sql(`DELETE FROM devices WHERE user_id=?2 AND ${won}`, marker, user.id),
    sql(
      `INSERT INTO devices (id,user_id,device_name,platform,refresh_token_hash,last_sync_at,created_at,refreshed_at)
         SELECT ?3,?2,?4,?5,?6,0,?7,?7 WHERE ${won}`,
      marker,
      user.id,
      device.id,
      device.name,
      device.platform,
      refreshHash,
      now,
    ),
  ]);
  if (!consumed.meta.changes || !rotated.meta.changes || !inserted.meta.changes) return null;
  return { userId: user.id, nickname: user.nickname, passportCode, accessToken, refreshToken };
}
