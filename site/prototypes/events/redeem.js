import {
  configureCors,
  limit,
  authenticateRequest,
  handleError,
  json,
  optionsResponse,
  readJson,
  requireDb,
  sha256Hex,
} from '../../functions/api/_lib/cloud.js';

export async function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    const { userId } = await authenticateRequest(request, env);
    await limit(request, env, 'event', 10, userId);
    const body = await readJson(request, 8 * 1024);
    const rawCode = String(body.code || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
    if (rawCode.length < 4 || rawCode.length > 64) {
      return json({ error: 'Invalid event code' }, 400, request);
    }

    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const codeHash = await sha256Hex(`event:${rawCode}`);
    const promo = await db
      .prepare(
        `SELECT code_hash, event_id, reward_id, achievement_id, max_uses, used_count, expires_at
         FROM event_codes WHERE code_hash = ?1`,
      )
      .bind(codeHash)
      .first();

    if (!promo) {
      return json({ error: 'Event code not found' }, 404, request);
    }
    if (promo.expires_at && Number(promo.expires_at) < now) {
      return json({ error: 'Event code has expired' }, 410, request);
    }

    const already = await db
      .prepare('SELECT redeemed_at FROM event_redemptions WHERE user_id = ?1 AND code_hash = ?2')
      .bind(userId, codeHash)
      .first();
    if (already) {
      return json(
        {
          ok: true,
          alreadyRedeemed: true,
          eventId: promo.event_id,
          rewardId: promo.reward_id || null,
          achievementId: promo.achievement_id || null,
        },
        200,
        request,
      );
    }

    if (Number(promo.max_uses) > 0 && Number(promo.used_count) >= Number(promo.max_uses)) {
      return json({ error: 'Event code usage limit reached' }, 410, request);
    }

    const stmts = [
      db
        .prepare('INSERT INTO event_redemptions (user_id, code_hash, redeemed_at) VALUES (?1, ?2, ?3)')
        .bind(userId, codeHash, now),
      db
        .prepare('UPDATE event_codes SET used_count = used_count + 1 WHERE code_hash = ?1')
        .bind(codeHash),
    ];
    if (promo.achievement_id) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO achievements (user_id, achievement_id, unlocked_on)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(user_id, achievement_id) DO UPDATE SET unlocked_on = MIN(unlocked_on, excluded.unlocked_on)`,
          )
          .bind(userId, promo.achievement_id, today),
      );
    }
    if (promo.reward_id) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO collection (user_id, reward_id, claimed_at, source)
             VALUES (?1, ?2, ?3, 'event')
             ON CONFLICT(user_id, reward_id) DO UPDATE SET claimed_at = MIN(claimed_at, excluded.claimed_at)`,
          )
          .bind(userId, promo.reward_id, now),
      );
    }

    await db.batch(stmts);
    return json(
      {
        ok: true,
        alreadyRedeemed: false,
        eventId: promo.event_id,
        rewardId: promo.reward_id || null,
        achievementId: promo.achievement_id || null,
        claimedAt: now,
      },
      200,
      request,
    );
  } catch (error) {
    return handleError(error, request);
  }
}
