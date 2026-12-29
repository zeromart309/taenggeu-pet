import { trustedEmail } from '../_lib/reissue.js';
import {
  authenticateRequest,
  configureCors,
  handleError,
  json,
  limit,
  optionsResponse,
  publicPassportId,
  readJson,
  requireDb,
  sanitizeNickname,
} from '../_lib/cloud.js';

const portraits = new Set([
  'classic-fresh-taenggeu',
  'baked-egg-official',
  'sauna-yangmeori',
  'winter-collar',
  'weekend-scarf',
  'pingu-hood',
  'gingham-wrap',
  'patchwork-egg',
]);

export function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}
async function profile({ request, env }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    const { userId } = await authenticateRequest(request, env);
    if (request.method === 'PATCH') {
      await limit(request, env, 'identity', 30, userId);
      const { nickname, portrait } = await readJson(request, 2048);
      if (
        (nickname !== undefined &&
          (typeof nickname !== 'string' || !nickname.trim() || nickname.length > 24)) ||
        (portrait !== undefined && !portraits.has(portrait))
      )
        return json({ error: 'Invalid profile' }, 400, request);
      await db
        .prepare(
          'UPDATE users SET nickname=COALESCE(?1,nickname), portrait=COALESCE(?2,portrait), updated_at=?3 WHERE id=?4',
        )
        .bind(
          nickname === undefined ? null : sanitizeNickname(nickname),
          portrait ?? null,
          Date.now(),
          userId,
        )
        .run();
    }
    const user = await db
      .prepare(`SELECT id AS userId, nickname, portrait, created_at / 1000 AS createdAt,
        CASE WHEN email IS NULL THEN 'none' WHEN ${trustedEmail} THEN 'verified'
          ELSE 'unverified' END AS emailState FROM users WHERE id=?1`)
      .bind(userId)
      .first();
    return json({ ...user, publicId: publicPassportId(userId) }, 200, request);
  } catch (error) {
    return handleError(error, request);
  }
}
export const onRequestGet = profile;
export const onRequestPatch = profile;
