import { portraitName } from '../_lib/card.js';
import { normalizeEmail, sendCard } from '../_lib/registration.js';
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
  publicPassportId,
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
    const portrait = portraitName(body.portrait);
    const deviceName = String(body.deviceName || '')
      .trim()
      .slice(0, 48);
    const platform = String(body.platform || 'unknown')
      .trim()
      .slice(0, 24);

    // Registration is nickname + optional email; the email is NOT verified (no code required).
    // Backwards compatibility with the v0.8.0 client, which only sends nickname/deviceId:
    // a missing email is allowed and creates an account with a NULL email. When an email
    // IS provided it is format-validated and must not already be in use.
    let address = null;
    let email = null;
    if (body.email !== undefined && body.email !== null && String(body.email).trim() !== '') {
      address = normalizeEmail(body.email);
      email = await passportLookupHex('email:' + address, env);
      if (await db.prepare('SELECT id FROM users WHERE email=?1').bind(email).first())
        return json({ error: 'Email already registered' }, 409, request);
    }

    const now = Date.now();
    const userId = randomId('usr_');
    const passportCode = generatePassportCode();
    const passportSalt = bytesToHex(randomBytes(16));
    const passportLookup = await passportLookupHex(passportCode, env);
    const passportHash = await hashPassportCode(passportCode, passportSalt);
    const refreshToken = generateRefreshToken();
    const refreshHash = await sha256Hex(refreshToken);

    const accessToken = await signAccessToken({ sub: userId, did: deviceId, sid: refreshHash }, env);
    // Issue user + device in one D1 transaction. A supplied legacy join code (if any) is
    // consumed for bookkeeping only; absence never blocks creation.
    const code = typeof body.code === 'string' && /^\d{6}$/.test(body.code) ? body.code : null;
    const codeHash = code && email ? await passportLookupHex('join:' + email + ':' + code, env) : '';
    let inserted, device;
    try {
      [inserted, device] = await db.batch([
        db
          .prepare(
            `INSERT INTO users
              (id, nickname, passport_lookup, passport_hash, passport_salt, profile_json, profile_updated_at, created_at, updated_at, email, email_verified_at, portrait)
             VALUES (?1, ?2, ?3, ?4, ?5, '{}', 0, ?6, ?6, ?7, NULL, ?8)`,
          )
          .bind(userId, nickname, passportLookup, passportHash, passportSalt, now, email, portrait),
        db
          .prepare(
            `INSERT INTO devices
              (id, user_id, device_name, platform, refresh_token_hash, last_sync_at, created_at, refreshed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?6)`,
          )
          .bind(deviceId, userId, deviceName, platform, refreshHash, now),
      ]);
    } catch (error) {
      // A concurrent registration with the same email loses on users.email UNIQUE.
      if (/UNIQUE|constraint/i.test(String(error?.message || '')))
        return json({ error: 'Email already registered' }, 409, request);
      throw error;
    }
    if (!inserted.meta.changes || !device.meta.changes)
      return json({ error: 'Registration failed' }, 422, request);
    if (codeHash) {
      await db
        .prepare(
          `UPDATE email_codes SET attempts=attempts+1,
             consumed_at=CASE WHEN code_hash=?1 THEN ?2 ELSE consumed_at END,
             user_id=CASE WHEN code_hash=?1 THEN ?3 ELSE user_id END
           WHERE email=?4 AND purpose='join' AND consumed_at IS NULL AND expires_at>?2
             AND attempts<5 AND code_hash=?1`,
        )
        .bind(codeHash, now, userId, email ?? '')
        .run();
    }
    const cardSent = address
      ? await sendCard(env, address, nickname, userId, now, portrait).catch(() => false)
      : false;
    return json(
      {
        userId,
        createdAt: Math.floor(now / 1000),
        emailState: email ? 'unverified' : 'none',
        publicId: publicPassportId(userId),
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
