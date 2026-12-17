import {
  configureCors,
  limit,
  generateRefreshToken, REFRESH_TTL_MS,
  handleError,
  json,
  maskEmail,
  optionsResponse,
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
    const body = await readJson(request, 8 * 1024);
    await limit(request, env, 'refresh', 30);
    const deviceId = sanitizeDeviceId(body.deviceId);
    const userId = String(body.userId || '').trim();
    const refreshToken = String(body.refreshToken || '').trim();
    if (!userId || !refreshToken) {
      return json({ error: 'Missing userId or refreshToken' }, 400, request);
    }

    const row = await db
      .prepare(
        `SELECT d.refreshed_at, d.refresh_token_hash, u.nickname, u.email, u.share_code, u.share_enabled
         FROM devices d
         JOIN users u ON u.id = d.user_id
         WHERE d.user_id = ?1 AND d.id = ?2`,
      )
      .bind(userId, deviceId)
      .first();

    if (!row || row.refreshed_at + REFRESH_TTL_MS <= Date.now()) {
      return json({ error: 'Invalid refresh token' }, 401, request);
    }

    const incomingHash = await sha256Hex(refreshToken);
    if (!timingSafeEqual(incomingHash, row.refresh_token_hash)) {
      return json({ error: 'Invalid refresh token' }, 401, request);
    }

    const nextRefreshToken = generateRefreshToken();
    const nextRefreshHash = await sha256Hex(nextRefreshToken);
    const rotated = await db
      .prepare('UPDATE devices SET refresh_token_hash = ?1, refreshed_at = ?4 WHERE user_id = ?2 AND id = ?3 AND refresh_token_hash = ?5')
      .bind(nextRefreshHash, userId, deviceId, Date.now(), incomingHash)
      .run();

    if (!rotated.meta.changes) return json({ error: 'Invalid refresh token' }, 401, request);
    const accessToken = await signAccessToken({ sub: userId, did: deviceId, sid: nextRefreshHash }, env);
    return json(
      {
        userId,
        nickname: row.nickname,
        shareCode: row.share_code,
        shareEnabled: Boolean(row.share_enabled),
        email: maskEmail(row.email),
        accessToken,
        refreshToken: nextRefreshToken,
      },
      200,
      request,
    );
  } catch (error) {
    return handleError(error, request);
  }
}
