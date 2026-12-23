import {
  authenticateRequest,
  bytesToHex,
  configureCors,
  generatePassportCode,
  generateRefreshToken,
  handleError,
  hashPassportCode,
  json,
  limit,
  normalizePassportCode,
  optionsResponse,
  passportLookupHex,
  randomBytes,
  readJson,
  sha256Hex,
  signAccessToken,
  timingSafeEqual,
} from '../_lib/cloud.js';

export function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  configureCors(request, env);
  const reply = (data, status = 200) => json(data, status, request);
  try {
    const { userId, deviceId, sid } = await authenticateRequest(request, env);
    const { action, passportCode, target, confirmation } = await readJson(request, 4096);
    await limit(request, env, 'manage', 24, userId);
    const query = (sql, ...args) => env.DB.prepare(sql).bind(userId, ...args);
    const user = await query('SELECT passport_salt, passport_hash FROM users WHERE id=?1').first();
    const code = normalizePassportCode(passportCode);
    if (
      !user ||
      !code ||
      !timingSafeEqual(await hashPassportCode(code, user.passport_salt), user.passport_hash)
    )
      return reply({ error: 'Invalid code' }, 403);

    const devices = query(
      'SELECT id, device_name, platform, created_at, last_sync_at FROM devices WHERE user_id=?1 ORDER BY created_at',
    );
    if (action === 'devices')
      return reply({ devices: (await devices.all()).results, current: deviceId });
    if (action === 'export') {
      const rows = await env.DB.batch([
        query(
          'SELECT id,nickname,portrait,created_at,updated_at,profile_json,profile_updated_at FROM users WHERE id=?1',
        ),
        devices,
        ...['daily_usage', 'achievements', 'collection'].map((table) =>
          query('SELECT * FROM ' + table + ' WHERE user_id=?1'),
        ),
        query('SELECT redeemed_at FROM event_redemptions WHERE user_id=?1'),
      ]);
      return reply(
        Object.fromEntries(
          ['profile', 'devices', 'daily', 'achievements', 'collection', 'redemptions'].map((key, i) => [
            key,
            rows[i].results,
          ]),
        ),
      );
    }

    // Recheck the session inside each mutation. Rotation uses the new random
    // lookup as a transaction marker so a losing request cannot revoke devices.
    const active = 'EXISTS(SELECT 1 FROM devices WHERE user_id=?1 AND id=?2 AND refresh_token_hash=?3)';
    const guarded = (sql, ...args) => query(sql, deviceId, sid, ...args);
    const stale = () => reply({ error: 'Session changed' }, 409);
    if (action === 'rotate') {
      const next = generatePassportCode();
      const salt = bytesToHex(randomBytes(16));
      const lookup = await passportLookupHex(next, env);
      const hash = await hashPassportCode(next, salt);
      const refreshToken = generateRefreshToken();
      const digest = await sha256Hex(refreshToken);
      const accessToken = await signAccessToken({ sub: userId, did: deviceId, sid: digest }, env);
      const now = Date.now();
      const [result] = await env.DB.batch([
        guarded(
          `UPDATE users SET passport_lookup=?4, passport_hash=?5, passport_salt=?6, updated_at=?7
          WHERE id=?1 AND passport_hash=?8 AND ${active}`,
          lookup,
          hash,
          salt,
          now,
          user.passport_hash,
        ),
        query(
          'DELETE FROM devices WHERE user_id=?1 AND id<>?2 AND EXISTS(SELECT 1 FROM users WHERE id=?1 AND passport_lookup=?3)',
          deviceId,
          lookup,
        ),
        query(
          'UPDATE devices SET refresh_token_hash=?3, refreshed_at=?4 WHERE user_id=?1 AND id=?2 AND EXISTS(SELECT 1 FROM users WHERE id=?1 AND passport_lookup=?5)',
          deviceId,
          digest,
          now,
          lookup,
        ),
      ]);
      return result.meta.changes ? reply({ passportCode: next, accessToken, refreshToken }) : stale();
    }
    if (action === 'delete' && confirmation === 'DELETE') {
      const [, result] = await env.DB.batch([
        guarded(
          `DELETE FROM email_codes WHERE (user_id=?1 OR email=(SELECT email FROM users WHERE id=?1)) AND ${active}`,
        ),
        guarded(`DELETE FROM users WHERE id=?1 AND ${active}`),
      ]);
      return result.meta.changes ? reply({ signedOut: true }) : stale();
    }
    if (action === 'logoutAll' || (action === 'revoke' && typeof target === 'string')) {
      const all = action === 'logoutAll';
      const result = await guarded(
        `DELETE FROM devices WHERE user_id=?1 AND ${active} AND (?4 IS NULL OR id=?4)`,
        all ? null : target,
      ).run();
      return result.meta.changes ? reply({ signedOut: all || target === deviceId }) : stale();
    }
    return reply({ error: 'Invalid action or missing confirmation' }, 400);
  } catch (error) {
    return handleError(error, request);
  }
}
