import {
  generateRefreshToken,
  handleError,
  hashPassportCode,
  json,
  maskEmail,
  normalizePassportCode,
  optionsResponse,
  passportLookupHex,
  readJson,
  requireDb,
  sanitizeDeviceId,
  sha256Hex,
  signAccessToken,
  timingSafeEqual,
} from '../_lib/cloud.js';

export async function onRequestOptions({ request }) {
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  try {
    const db = requireDb(env);
    const body = await readJson(request, 16 * 1024);
    const deviceId = sanitizeDeviceId(body.deviceId);
    const passportCode = normalizePassportCode(body.passportCode);
    if (!passportCode) {
      return json({ error: 'Invalid passport code format' }, 400, request);
    }
    const deviceName = String(body.deviceName || '').trim().slice(0, 48);
    const platform = String(body.platform || 'unknown').trim().slice(0, 24);

    const lookup = await passportLookupHex(passportCode, env);
    const user = await db
      .prepare(
        `SELECT id, nickname, email, passport_hash, passport_salt, share_code, share_enabled
         FROM users WHERE passport_lookup = ?1`,
      )
      .bind(lookup)
      .first();

    if (!user) {
      return json({ error: 'Passport code not found' }, 404, request);
    }

    const computedHash = await hashPassportCode(passportCode, user.passport_salt);
    if (!timingSafeEqual(computedHash, user.passport_hash)) {
      return json({ error: 'Passport code not found' }, 404, request);
    }

    const now = Date.now();
    const refreshToken = generateRefreshToken();
    const refreshHash = await sha256Hex(refreshToken);

    await db
      .prepare(
        `INSERT INTO devices (id, user_id, device_name, platform, refresh_token_hash, last_sync_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)
         ON CONFLICT(user_id, id) DO UPDATE SET
           device_name = excluded.device_name,
           platform = excluded.platform,
           refresh_token_hash = excluded.refresh_token_hash`,
      )
      .bind(deviceId, user.id, deviceName, platform, refreshHash, now)
      .run();

    const accessToken = await signAccessToken({ sub: user.id, did: deviceId }, env);
    return json(
      {
        userId: user.id,
        nickname: user.nickname,
        shareCode: user.share_code,
        shareEnabled: Boolean(user.share_enabled),
        email: maskEmail(user.email),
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
