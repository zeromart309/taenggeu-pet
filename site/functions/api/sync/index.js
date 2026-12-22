import {
  automaticBudget,
  configureCors,
  limit,
  authenticateRequest,
  handleError,
  json,
  optionsResponse,
  readJson,
  requireDb,
} from '../_lib/cloud.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

const settingsKeys = ['theme','language','soundProfile','keyboardLayout','cameraPreset',
  'customCameraOrbit','posture','activePreset','slots','tints','cursorSkinMode','cursorPresetId'];
const deskKeys = ['id','name','activePreset','slots','tints','cameraPreset','customCameraOrbit',
  'keyboardLayout','posture','scale','petScale','keyboardScale','mouseScale','mouseGap','opacity'];
const record = v => v && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) => record(v) && Object.keys(v).length === keys.length &&
  keys.every(key => Object.hasOwn(v, key));
const short = v => typeof v === 'string' && v.length <= 128;
function validAppearance(v, keys) {
  if (!exact(v, keys)) return false;
  const orbit = v.customCameraOrbit;
  return (!orbit ? orbit === null : exact(orbit, ['yaw','pitch']) &&
    Number.isFinite(orbit.yaw) && Number.isFinite(orbit.pitch)) &&
    exact(v.slots, ['bodyFinish','shell','face','headwear','eyewear','keyboard']) &&
    Object.values(v.slots).every(value => value === null || short(value)) &&
    record(v.tints) && Object.values(v.tints).every(map => record(map) && Object.values(map).every(short)) &&
    keys.every(key => {
      if (['slots','tints','customCameraOrbit'].includes(key)) return true;
      if (key === 'id') return Number.isInteger(v.id) && v.id >= 0 && v.id <= 4294967295;
      if (['scale','petScale','keyboardScale','mouseScale','mouseGap','opacity'].includes(key))
        return Number.isFinite(v[key]);
      return short(v[key]);
    });
}

const numbers = ['scale','petScale','keyboardScale','mouseScale','mouseGap','opacity',
  'keyboardVolume','interactionVolume','fpsCap','cursorSize'];
const flags = ['soundEnabled','taeyeonStars','showMouseClickHints','showMouseWheelHints',
  'showKeyBubbles','keyboardHorizontal','powerSaveFullscreen','hideOnFullscreen',
  'cursorKeepTextBeam','alwaysOnTop','positionLocked','autostart','clickThrough',
  'cursorEnabled','cursorRestoreOnQuit','musicHeadphones','audioBeat','albumMotion','albumNotice',
  'albumSound','waterEnabled','stretchEnabled','eyesEnabled'];
const minutes = ['customMinutes','waterMinutes','stretchMinutes','eyesMinutes'];
const renderKeys = ['renderMode','renderActive','renderIdle','renderSleep','renderDpr','renderAa',
  'renderShadows','renderParticles','renderMouse','renderBattery','renderRemote'];
function validLook(v) {
  if (!record(v) || !short(v.presetId) || !v.presetId.startsWith('custom-') ||
      !short(v.name) || v.bodyVariant !== 'regular') return false;
  const numeric = ['scale','opacity','fpsCap','keyboardScale','mouseScale'];
  if (!Object.keys(v).every(k => ['presetId','name','bodyVariant','slots','tints'].includes(k)
    || numeric.includes(k) && Number.isFinite(v[k]))) return false;
  return validAppearance({slots:v.slots,tints:v.tints,customCameraOrbit:null},
    ['slots','tints','customCameraOrbit']);
}

function validExtras(extra, clocks) {
  const keys = [...settingsKeys, ...numbers, ...flags, ...minutes, ...renderKeys, 'windowAnchor', 'pins'];
  return record(extra) && Object.entries(extra).every(([k,v]) =>
    k === 'windowAnchor' ? Array.isArray(v) && v.length === 2 &&
      v.every(n => Number.isInteger(n) && n >= 0 && n <= 10000) :
    minutes.includes(k) ? Number.isInteger(v) && v >= 1 && v <= 240 :
    renderKeys.includes(k) ? typeof v === 'string' && /^[a-z0-9.]{1,12}$/.test(v) :
    k === 'pins' ? Array.isArray(v) && v.length <= 3 && v.every(id => short(id) && ID_RE.test(id)) :
    numbers.includes(k) ? Number.isFinite(v) : flags.includes(k) && typeof v === 'boolean') &&
    record(clocks) && Object.entries(clocks).every(([k,v]) =>
      keys.includes(k) && Number.isSafeInteger(v) && v >= 0);
}

function validDate(date) {
  if (typeof date !== 'string' || !DATE_RE.test(date)) return false;
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date);
}

function clampInt(value, max) {
  const n = Math.floor(Number(value) || 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, max);
}

export async function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    const { userId, deviceId } = await authenticateRequest(request, env);
    await limit(request, env, 'sync', 12, userId);
    const body = await readJson(request, 512 * 1024);
    const now = Date.now();

    const quota = Number(env.SYNC_BUDGET_PERCENT || 0);
    if (body.automatic) {
      if (quota >= 100) return json({error:'Paused'},429,request,{'Retry-After':'21600'});
      await automaticBudget(env, deviceId);
    }
    const statements = [];

    // 1. Upsert daily usage for THIS device (monotonic MAX per device/day, sanity-clamped)
    const daily = body.daily && typeof body.daily === 'object' ? body.daily : {};
    if (body.daily !== undefined && !record(body.daily)) return json({error:'Invalid daily'},400,request);
    const dailyEntries = Object.entries(daily).filter(([date]) => validDate(date)).sort(([a], [b]) => a.localeCompare(b));
    if (dailyEntries.length > 20 || dailyEntries.length !== Object.keys(daily).length)
      return json({ error:'Invalid daily batch' },400,request);
    const acceptedDays = [];
    for (const [date, totals] of dailyEntries) {
      if (!record(totals)) return json({error:'Invalid totals'},400,request);
      if (quota >= 80 && date !== body.localToday) continue;
      acceptedDays.push(date);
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
              updated_at = excluded.updated_at
              WHERE excluded.seconds > seconds OR excluded.key_presses > key_presses
                OR excluded.mouse_clicks > mouse_clicks OR excluded.focus_sessions > focus_sessions
                OR excluded.album_0_ms > album_0_ms OR excluded.album_1_ms > album_1_ms
                OR excluded.album_2_ms > album_2_ms OR excluded.workshop_saves > workshop_saves
                OR excluded.workshop_exports > workshop_exports OR excluded.pet_interactions > pet_interactions`,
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
      if (!ID_RE.test(id) || !validDate(date)) continue;
      statements.push(
        db
          .prepare(
            `INSERT INTO achievements (user_id, achievement_id, unlocked_on)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(user_id, achievement_id) DO UPDATE SET
               unlocked_on = MIN(unlocked_on, excluded.unlocked_on) WHERE excluded.unlocked_on < unlocked_on`,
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
               claimed_at = MIN(claimed_at, excluded.claimed_at) WHERE excluded.claimed_at < claimed_at`,
          )
          .bind(userId, id, ts),
      );
    }

    // Atomic full snapshot. updatedAt is the last observed server revision.
    if (body.cloudProfile) {
      const { settings, deskProfiles, updatedAt, extra = {}, clocks = {}, looks = [] } = body.cloudProfile;
      if (!Number.isSafeInteger(updatedAt) || updatedAt < 0 ||
          !Array.isArray(looks) || looks.length > 48 || !looks.every(validLook) ||
          !validExtras(extra, clocks) || !validAppearance(settings, settingsKeys) || !Array.isArray(deskProfiles) ||
          deskProfiles.length > 24 || !deskProfiles.every(d => validAppearance(d, deskKeys)) ||
          new Set(deskProfiles.map(d => d.id)).size !== deskProfiles.length) {
        return json({ error: 'Invalid profile' }, 400, request);
      }
      const serialized = JSON.stringify({ settings, deskProfiles, extra, clocks, looks });
      if (new TextEncoder().encode(serialized).length > 128 * 1024)
        return json({ error: 'Profile too large' }, 413, request);
      statements.push(db.prepare(`UPDATE users SET profile_json = ?1,
        profile_updated_at = MAX(profile_updated_at + 1, ?2), updated_at = ?2
        WHERE id = ?3 AND profile_updated_at = ?4 AND profile_json != ?1`)
        .bind(serialized, now, userId, updatedAt));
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
          `SELECT date, device_id = ?2 AS own,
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
           WHERE user_id = ?1
           GROUP BY date, own`,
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
          'SELECT nickname, profile_json, profile_updated_at FROM users WHERE id = ?1',
        )
        .bind(userId)
        .first(),
    ]);

    const peerDays = {};
    const ownDays = {};
    for (const row of peerRows.results || []) {
      (row.own ? ownDays : peerDays)[row.date] = {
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
        acceptedDays,
        user: userRow
          ? {
              userId,
              nickname: userRow.nickname,
            }
          : null,
        peerDays,
        ownDays,
        unlocked: mergedUnlocked,
        collection: mergedCollection,
        cloudProfile: {
          updatedAt: Number(userRow?.profile_updated_at) || 0,
          looks: parsedProfile.looks || [],
          extra: parsedProfile.extra || {}, clocks: parsedProfile.clocks || {},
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
