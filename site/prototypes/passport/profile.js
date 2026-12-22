import {
  configureCors,
  authenticateRequest,
  handleError,
  json,
  maskEmail,
  optionsResponse,
  readJson,
  requireDb,
  sanitizeNickname,
} from '../../functions/api/_lib/cloud.js';

export async function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

export async function onRequestPatch({ request, env }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    const { userId } = await authenticateRequest(request, env);
    const body = await readJson(request, 8 * 1024);

    const user = await db
      .prepare('SELECT id, nickname, email, share_code, share_enabled FROM users WHERE id = ?1')
      .bind(userId)
      .first();
    if (!user) return json({ error: 'User not found' }, 404, request);

    const nickname =
      body.nickname !== undefined ? sanitizeNickname(body.nickname) : user.nickname;
    const shareEnabled =
      typeof body.shareEnabled === 'boolean' ? (body.shareEnabled ? 1 : 0) : user.share_enabled;

    await db
      .prepare('UPDATE users SET nickname = ?1, share_enabled = ?2, updated_at = ?3 WHERE id = ?4')
      .bind(nickname, shareEnabled, Date.now(), userId)
      .run();

    return json(
      {
        userId,
        nickname,
        shareCode: user.share_code,
        shareEnabled: Boolean(shareEnabled),
        email: maskEmail(user.email),
      },
      200,
      request,
    );
  } catch (error) {
    return handleError(error, request);
  }
}
