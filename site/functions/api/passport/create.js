import { registrationProof, sendCard } from '../_lib/registration.js';
import {
  configureCors,
  limit,
  bytesToHex,
  generatePassportCode,
  generateRefreshToken,
  handleError,
  hashPassportCode,
  json,
  optionsResponse,
  passportLookupHex,
  randomBytes,
  randomId,
  readJson,
  requireDb,
  sanitizeDeviceId,
  sanitizeNickname,
  sha256Hex,
  signAccessToken,
} from '../_lib/cloud.js';

export async function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    await limit(request, env, 'create', 5);
    const body = await readJson(request, 16 * 1024);
    const deviceId = sanitizeDeviceId(body.deviceId);
    if (typeof body.nickname !== 'string' || !body.nickname.trim() || body.nickname.length > 24)
      return json({ error: 'Nickname required' }, 400, request);
    const nickname = sanitizeNickname(body.nickname);
    const deviceName = String(body.deviceName || '')
      .trim()
      .slice(0, 48);
    const platform = String(body.platform || 'unknown')
      .trim()
      .slice(0, 24);

    const { address, email, hash } = await registrationProof(body, env);
    const now = Date.now();
    const userId = randomId('usr_');
    const passportCode = generatePassportCode();
    const passportSalt = bytesToHex(randomBytes(16));
    const passportLookup = await passportLookupHex(passportCode, env);
    const passportHash = await hashPassportCode(passportCode, passportSalt);
    const refreshToken = generateRefreshToken();
    const refreshHash = await sha256Hex(refreshToken);

    const accessToken = await signAccessToken({ sub: userId, did: deviceId, sid: refreshHash }, env);
    // Claim the OTP and issue both records in one D1 transaction.
    const [, issuance] = await db.batch([
      db
        .prepare(
          `UPDATE email_codes SET attempts=attempts+1,
        consumed_at=CASE WHEN code_hash=?1 OR attempts>=4 THEN ?2 END,
        user_id=CASE WHEN code_hash=?1 THEN ?3 END
        WHERE email=?4 AND purpose='join' AND consumed_at IS NULL AND expires_at>?2
          AND attempts<5 AND NOT EXISTS (SELECT 1 FROM users WHERE email=?4)`,
        )
        .bind(hash, now, userId, email),
      db
        .prepare(
          `INSERT INTO users
            (id, nickname, passport_lookup, passport_hash, passport_salt, profile_json, profile_updated_at, created_at, updated_at, email, email_verified_at)
           SELECT ?1, ?2, ?3, ?4, ?5, '{}', 0, ?6, ?6, ?7, ?6
           WHERE EXISTS (SELECT 1 FROM email_codes WHERE email=?7 AND purpose='join' AND user_id=?1)`,
        )
        .bind(userId, nickname, passportLookup, passportHash, passportSalt, now, email),
      db
        .prepare(
          `INSERT INTO devices
            (id, user_id, device_name, platform, refresh_token_hash, last_sync_at, created_at, refreshed_at)
           SELECT ?1, ?2, ?3, ?4, ?5, 0, ?6, ?6 WHERE EXISTS (SELECT 1 FROM users WHERE id=?2)`,
        )
        .bind(deviceId, userId, deviceName, platform, refreshHash, now),
    ]);

    if (!issuance.meta.changes) return json({ error: 'Verification failed' }, 422, request);
    const cardSent = await sendCard(env, address, nickname, userId, now).then(
      () => true,
      () => false,
    );
    return json(
      {
        userId,
        nickname,
        passportCode,
        cardSent,
        accessToken,
        refreshToken,
      },
      201,
      request,
    );
  } catch (error) {
    return handleError(error, request);
  }
}
