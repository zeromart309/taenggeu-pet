import {
  configureCors,
  handleError,
  json,
  limit,
  optionsResponse,
  passportLookupHex,
  readJson,
  requireDb,
  sanitizeDeviceId,
} from '../../_lib/cloud.js';
import { reissue, trustedEmail } from '../../_lib/reissue.js';
import { normalizeEmail } from '../../_lib/registration.js';

export function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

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

    const user = await db
      .prepare(`SELECT id,nickname,email,passport_lookup FROM users WHERE email=?1 AND ${trustedEmail}`)
      .bind(email)
      .first();
    const result =
      user && (await reissue(env, user, email, code, { id: deviceId, name: deviceName, platform }));
    return result ? json(result, 200, request) : json({ error: 'Invalid or expired code' }, 401, request);
  } catch (error) {
    return handleError(error, request);
  }
}
