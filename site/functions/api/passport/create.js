import {
  configureCors,
  limit,
  bytesToHex,
  generatePassportCode,
  generateRefreshToken,
  generateShareCode,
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
    const nickname = sanitizeNickname(body.nickname);
    const deviceName = String(body.deviceName || '').trim().slice(0, 48);
    const platform = String(body.platform || 'unknown').trim().slice(0, 24);

    const now = Date.now();
    const userId = randomId('usr_');
    const passportCode = generatePassportCode();
    const passportSalt = bytesToHex(randomBytes(16));
    const passportLookup = await passportLookupHex(passportCode, env);
    const passportHash = await hashPassportCode(passportCode, passportSalt);
    const shareCode = generateShareCode();
    const refreshToken = generateRefreshToken();
    const refreshHash = await sha256Hex(refreshToken);

    await db.batch([
      db
        .prepare(
          `INSERT INTO users
            (id, nickname, passport_lookup, passport_hash, passport_salt, share_code, share_enabled, profile_json, profile_updated_at, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, '{}', 0, ?7, ?7)`,
        )
        .bind(userId, nickname, passportLookup, passportHash, passportSalt, shareCode, now),
      db
        .prepare(
          `INSERT INTO devices
            (id, user_id, device_name, platform, refresh_token_hash, last_sync_at, created_at, refreshed_at)
           VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?6)`,
        )
        .bind(deviceId, userId, deviceName, platform, refreshHash, now),
    ]);

    const accessToken = await signAccessToken({ sub: userId, did: deviceId, sid: refreshHash }, env);
    return json(
      {
        userId,
        nickname,
        passportCode,
        shareCode,
        shareEnabled: false,
        email: null,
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
