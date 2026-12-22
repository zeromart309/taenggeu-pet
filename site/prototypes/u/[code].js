import { configureCors, limit, handleError, json, optionsResponse, requireDb } from '../../functions/api/_lib/cloud.js';

export async function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

export async function onRequestGet({ request, env, params }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    await limit(request, env, 'wall', 60);
    const code = String(params?.code || '').trim().toLowerCase();
    if (!/^[a-z0-9]{20}$/.test(code)) {
      return json({ error: 'Invalid share code' }, 400, request);
    }

    const user = await db
      .prepare(
        `SELECT id, nickname, share_code, share_enabled, created_at
         FROM users WHERE share_code = ?1`,
      )
      .bind(code)
      .first();

    if (!user || !user.share_enabled) {
      return json({ error: 'Public profile not found' }, 404, request);
    }

    const [totals, activeDays, achievements, collectionCount] = await Promise.all([
      db
        .prepare(
          `SELECT
            COALESCE(SUM(seconds), 0) AS seconds,
            COALESCE(SUM(key_presses), 0) AS key_presses
           FROM daily_usage WHERE user_id = ?1`,
        )
        .bind(user.id)
        .first(),
      db
        .prepare('SELECT COUNT(DISTINCT date) AS days FROM daily_usage WHERE user_id = ?1')
        .bind(user.id)
        .first(),
      db
        .prepare(
          'SELECT achievement_id, unlocked_on FROM achievements WHERE user_id = ?1 ORDER BY unlocked_on ASC',
        )
        .bind(user.id)
        .all(),
      db
        .prepare('SELECT COUNT(*) AS count FROM collection WHERE user_id = ?1')
        .bind(user.id)
        .first(),
    ]);

    return json(
      {
        nickname: user.nickname,
        shareCode: user.share_code,
        memberSince: new Date(Number(user.created_at) || Date.now()).toISOString().slice(0, 10),
        stats: {
          activeDays: Number(activeDays?.days) || 0,
          seconds: Number(totals?.seconds) || 0,
          keyPresses: Number(totals?.key_presses) || 0,
        },
        achievements: (achievements.results || []).map((row) => ({
          id: row.achievement_id,
          unlockedOn: row.unlocked_on,
        })),
        collectionCount: Number(collectionCount?.count) || 0,
        appearance: null,
      },
      200,
      request,
    );
  } catch (error) {
    return handleError(error, request);
  }
}
