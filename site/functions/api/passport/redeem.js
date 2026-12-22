import {
  configureCors,
  limit,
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

export async function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    const body = await readJson(request, 16 * 1024);
    const deviceId = sanitizeDeviceId(body.deviceId);
    const passportCode = normalizePassportCode(body.passportCode);
    await limit(request, env, 'login', 20);
    if (!passportCode) return json({ error: 'Invalid passport' }, 401, request);
    await limit(request, env, 'passport', 5, passportCode);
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

    const computedHash = await hashPassportCode(passportCode, user?.passport_salt ?? '0'.repeat(32));
    if (!user || !timingSafeEqual(computedHash, user.passport_hash)) {
      return json({ error: 'Invalid passport' }, 401, request);
    }

    const now = Date.now();
    const refreshToken = generateRefreshToken();
    const refreshHash = await sha256Hex(refreshToken);

    const inserted = await db
      .prepare(
        `INSERT INTO devices (id, user_id, device_name, platform, refresh_token_hash, last_sync_at, created_at, refreshed_at)
         SELECT ?1, ?2, ?3, ?4, ?5, 0, ?6, ?6 FROM users WHERE id=?2 AND passport_lookup=?7
         ON CONFLICT(user_id, id) DO UPDATE SET
           device_name = excluded.device_name,
           platform = excluded.platform,
           refreshed_at = excluded.refreshed_at, refresh_token_hash = excluded.refresh_token_hash`,
      )
      .bind(deviceId, user.id, deviceName, platform, refreshHash, now, lookup)
      .run();

    if (!inserted.meta.changes) return json({ error: "Invalid passport" }, 401, request);
    const accessToken = await signAccessToken({ sub: user.id, did: deviceId, sid: refreshHash }, env);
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
