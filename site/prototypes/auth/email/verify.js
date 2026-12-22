import {
  configureCors,
  limit,
  authenticateRequest,
  generateRefreshToken,
  handleError,
  json,
  maskEmail,
  optionsResponse,
  readJson,
  requireDb,
  sanitizeDeviceId,
  sanitizeEmail,
  sha256Hex, passportLookupHex,
  signAccessToken,
  timingSafeEqual,
} from '../../../functions/api/_lib/cloud.js';

const MAX_ATTEMPTS = 5;

export async function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    const body = await readJson(request, 8 * 1024);
    const address = sanitizeEmail(body.email);
    const email = await passportLookupHex('email:' + address, env);
    await limit(request, env, 'email', 20);
    const purpose = body.purpose === 'bind' ? 'bind' : 'recover';
    const code = String(body.code || '').trim();
    if (!/^\d{6}$/.test(code)) {
      return json({ error: 'Verification code must be 6 digits' }, 400, request);
    }

    let authedUserId = null;
    if (purpose === 'bind') {
      const auth = await authenticateRequest(request, env);
      authedUserId = auth.userId;
    }

    const now = Date.now();
    const record = await db
      .prepare(
        `SELECT id, user_id, code_hash, attempts, expires_at, consumed_at
         FROM email_codes
         WHERE email = ?1 AND purpose = ?2
         ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(email, purpose)
      .first();

    if (!record || record.consumed_at || Number(record.expires_at) < now) {
      return json({ error: 'Verification code expired or not found' }, 400, request);
    }
    if (Number(record.attempts) >= MAX_ATTEMPTS) {
      return json({ error: 'Too many invalid attempts, please request a new code' }, 429, request);
    }
    if (purpose === 'bind' && record.user_id !== authedUserId) {
      return json({ error: 'Verification code does not match current account' }, 403, request);
    }

    const expectedHash = await passportLookupHex(`otp:${email}:${purpose}:${code}`, env);
    if (!timingSafeEqual(expectedHash, record.code_hash)) {
      await db
        .prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?1')
        .bind(record.id)
        .run();
      return json({ error: 'Invalid verification code' }, 400, request);
    }

    const consumed = await db
      .prepare('UPDATE email_codes SET consumed_at = ?1 WHERE id = ?2 AND consumed_at IS NULL AND attempts < 5')
      .bind(now, record.id)
      .run();

    if (!consumed.meta.changes) return json({ error: 'Invalid verification code' }, 400, request);
    if (purpose === 'bind') {
      await db
        .prepare('UPDATE users SET email = ?1, email_verified_at = ?2, updated_at = ?2 WHERE id = ?3')
        .bind(email, now, authedUserId)
        .run();
      return json({ ok: true, email: maskEmail(email) }, 200, request);
    }

    // Recover flow: attach device and issue new tokens
    const deviceId = sanitizeDeviceId(body.deviceId);
    const deviceName = String(body.deviceName || '').trim().slice(0, 48);
    const platform = String(body.platform || 'unknown').trim().slice(0, 24);
    const user = await db
      .prepare('SELECT id, nickname, email, share_code, share_enabled FROM users WHERE id = ?1 AND email = ?2')
      .bind(record.user_id, email)
      .first();
    if (!user) return json({ error: 'Account not found' }, 404, request);

    const refreshToken = generateRefreshToken();
    const refreshHash = await sha256Hex(refreshToken);
    await db
      .prepare(
        `INSERT INTO devices (id, user_id, device_name, platform, refresh_token_hash, last_sync_at, created_at, refreshed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?6)
         ON CONFLICT(user_id, id) DO UPDATE SET
           device_name = excluded.device_name,
           platform = excluded.platform,
           refreshed_at = excluded.refreshed_at, refresh_token_hash = excluded.refresh_token_hash`,
      )
      .bind(deviceId, user.id, deviceName, platform, refreshHash, now)
      .run();

    const accessToken = await signAccessToken({ sub: user.id, did: deviceId, sid: refreshHash }, env);
    return json(
      {
        userId: user.id,
        nickname: user.nickname,
        email: maskEmail(user.email),
        shareCode: user.share_code,
        shareEnabled: Boolean(user.share_enabled),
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
