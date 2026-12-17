import {
  authenticateRequest,
  handleError,
  json,
  maskEmail,
  optionsResponse,
  readJson,
  requireDb,
} from '../_lib/cloud.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

function clampInt(value, max) {
  const n = Math.floor(Number(value) || 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, max);
}

export async function onRequestOptions({ request }) {
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  try {
    const db = requireDb(env);
    const { userId, deviceId } = await authenticateRequest(request, env);
    const body = await readJson(request, 512 * 1024);
    const now = Date.now();

    const statements = [];

    // 1. Upsert daily usage for THIS device (monotonic MAX per device/day, sanity-clamped)
    const daily = body.daily && typeof body.daily === 'object' ? body.daily : {};
    const dailyEntries = Object.entries(daily).slice(0, 730);
    for (const [date, totals] of dailyEntries) {
      if (!DATE_RE.test(date) || !totals || typeof totals !== 'object') continue;
      const albumMs = Array.isArray(totals.albumMs) ? totals.albumMs : [0, 0, 0];
      statements.push(
        db
          .prepare(
            `INSERT INTO daily_usage (
              user_id, device_id, date,
              seconds, key_presses, mouse_clicks, focus_sessions,
              album_0_ms, album_1_ms, album_2_ms,
              workshop_saves, workshop_exports, pet_interactions, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
            ON CONFLICT(user_id, device_id, date) DO UPDATE SET
              seconds = MAX(seconds, excluded.seconds),
              key_presses = MAX(key_presses, excluded.key_presses),
              mouse_clicks = MAX(mouse_clicks, excluded.mouse_clicks),
              focus_sessions = MAX(focus_sessions, excluded.focus_sessions),
              album_0_ms = MAX(album_0_ms, excluded.album_0_ms),
              album_1_ms = MAX(album_1_ms, excluded.album_1_ms),
              album_2_ms = MAX(album_2_ms, excluded.album_2_ms),
              workshop_saves = MAX(workshop_saves, excluded.workshop_saves),
              workshop_exports = MAX(workshop_exports, excluded.workshop_exports),
              pet_interactions = MAX(pet_interactions, excluded.pet_interactions),
              updated_at = excluded.updated_at`,
          )
          .bind(
            userId,
            deviceId,
            date,
            clampInt(totals.seconds, 86400),
            clampInt(totals.keyPresses, 500000),
            clampInt(totals.mouseClicks, 500000),
            clampInt(totals.focusSessions, 96),
            clampInt(albumMs[0], 86400000),
            clampInt(albumMs[1], 86400000),
            clampInt(albumMs[2], 86400000),
            clampInt(totals.workshopSaves, 5000),
            clampInt(totals.workshopExports, 5000),
            clampInt(totals.petInteractions, 100000),
            now,
          ),
      );
    }

    // 2. Upsert achievements keeping earliest unlock date
    const unlocked = body.unlocked && typeof body.unlocked === 'object' ? body.unlocked : {};
    for (const [id, date] of Object.entries(unlocked).slice(0, 200)) {
      if (!ID_RE.test(id) || !DATE_RE.test(String(date || ''))) continue;
      statements.push(
        db
          .prepare(
            `INSERT INTO achievements (user_id, achievement_id, unlocked_on)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(user_id, achievement_id) DO UPDATE SET
               unlocked_on = MIN(unlocked_on, excluded.unlocked_on)`,
          )
          .bind(userId, id, date),
      );
    }

    // 3. Upsert collection keeping earliest claim timestamp
    const collection =
      body.collection && typeof body.collection === 'object' ? body.collection : {};
    for (const [id, claimedAt] of Object.entries(collection).slice(0, 300)) {
      if (!ID_RE.test(id)) continue;
      const ts = clampInt(claimedAt, now + 86400000);
      if (ts <= 0) continue;
      statements.push(
        db
          .prepare(
            `INSERT INTO collection (user_id, reward_id, claimed_at, source)
             VALUES (?1, ?2, ?3, 'achievement')
             ON CONFLICT(user_id, reward_id) DO UPDATE SET
               claimed_at = MIN(claimed_at, excluded.claimed_at)`,
          )
          .bind(userId, id, ts),
      );
    }

    // 4. Update cloud appearance/profiles if client snapshot is newer
    if (body.cloudProfile && typeof body.cloudProfile === 'object') {
      const updatedAt = clampInt(body.cloudProfile.updatedAt, now + 86400000);
      if (updatedAt > 0) {
        const serialized = JSON.stringify({
          settings: body.cloudProfile.settings || null,
          deskProfiles: Array.isArray(body.cloudProfile.deskProfiles)
            ? body.cloudProfile.deskProfiles.slice(0, 24)
            : [],
        });
        if (serialized.length <= 128 * 1024) {
          statements.push(
            db
              .prepare(
                `UPDATE users
                 SET profile_json = ?1, profile_updated_at = ?2, updated_at = ?3
                 WHERE id = ?4 AND profile_updated_at < ?2`,
              )
              .bind(serialized, updatedAt, now, userId),
          );
        }
      }
    }

    statements.push(
      db
        .prepare('UPDATE devices SET last_sync_at = ?1 WHERE user_id = ?2 AND id = ?3')
        .bind(now, userId, deviceId),
    );

    if (statements.length > 0) {
      await db.batch(statements);
    }

    // 5. Read back merged state for client
    const [peerRows, unlockedRows, collectionRows, userRow] = await Promise.all([
      db
        .prepare(
          `SELECT date,
            SUM(seconds) AS seconds,
            SUM(key_presses) AS key_presses,
            SUM(mouse_clicks) AS mouse_clicks,
            SUM(focus_sessions) AS focus_sessions,
            SUM(album_0_ms) AS album_0_ms,
            SUM(album_1_ms) AS album_1_ms,
            SUM(album_2_ms) AS album_2_ms,
            SUM(workshop_saves) AS workshop_saves,
            SUM(workshop_exports) AS workshop_exports,
            SUM(pet_interactions) AS pet_interactions
           FROM daily_usage
           WHERE user_id = ?1 AND device_id != ?2
           GROUP BY date`,
        )
        .bind(userId, deviceId)
        .all(),
      db
        .prepare('SELECT achievement_id, unlocked_on FROM achievements WHERE user_id = ?1')
        .bind(userId)
        .all(),
      db
        .prepare('SELECT reward_id, claimed_at FROM collection WHERE user_id = ?1')
        .bind(userId)
        .all(),
      db
        .prepare(
          'SELECT nickname, email, share_code, share_enabled, profile_json, profile_updated_at FROM users WHERE id = ?1',
        )
        .bind(userId)
        .first(),
    ]);

    const peerDays = {};
    for (const row of peerRows.results || []) {
      peerDays[row.date] = {
        seconds: Number(row.seconds) || 0,
        keyPresses: Number(row.key_presses) || 0,
        mouseClicks: Number(row.mouse_clicks) || 0,
        focusSessions: Number(row.focus_sessions) || 0,
        albumMs: [
          Number(row.album_0_ms) || 0,
          Number(row.album_1_ms) || 0,
          Number(row.album_2_ms) || 0,
        ],
        workshopSaves: Number(row.workshop_saves) || 0,
        workshopExports: Number(row.workshop_exports) || 0,
        petInteractions: Number(row.pet_interactions) || 0,
      };
    }

    const mergedUnlocked = {};
    for (const row of unlockedRows.results || []) {
      mergedUnlocked[row.achievement_id] = row.unlocked_on;
    }

    const mergedCollection = {};
    for (const row of collectionRows.results || []) {
      mergedCollection[row.reward_id] = Number(row.claimed_at) || 0;
    }

    let parsedProfile = { settings: null, deskProfiles: [] };
    try {
      parsedProfile = JSON.parse(userRow?.profile_json || '{}');
    } catch {
      // ignore corrupted legacy json
    }

    return json(
      {
        serverTime: now,
        user: userRow
          ? {
              userId,
              nickname: userRow.nickname,
              email: maskEmail(userRow.email),
              shareCode: userRow.share_code,
              shareEnabled: Boolean(userRow.share_enabled),
            }
          : null,
        peerDays,
        unlocked: mergedUnlocked,
        collection: mergedCollection,
        cloudProfile: {
          updatedAt: Number(userRow?.profile_updated_at) || 0,
          settings: parsedProfile.settings || null,
          deskProfiles: Array.isArray(parsedProfile.deskProfiles)
            ? parsedProfile.deskProfiles
            : [],
        },
      },
      200,
      request,
    );
  } catch (error) {
    return handleError(error, request);
  }
}
