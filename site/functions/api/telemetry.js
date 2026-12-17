import { handleError, json, optionsResponse, readJson, requireDb } from './_lib/cloud.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function safeToken(raw, fallback = 'unknown', maxLen = 24) {
  const value = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '');
  return value ? value.slice(0, maxLen) : fallback;
}

export async function onRequestOptions({ request }) {
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  try {
    const db = requireDb(env);
    const body = await readJson(request, 8 * 1024);
    const today = new Date().toISOString().slice(0, 10);
    const date = DATE_RE.test(body.date || '') ? body.date : today;
    const appVersion = safeToken(body.appVersion, '0.0.0', 20);
    const os = safeToken(body.os, 'unknown', 16);
    const arch = safeToken(body.arch, 'unknown', 16);
    const locale = safeToken(body.locale, 'unknown', 16);
    const syncEnabled = body.syncEnabled ? 1 : 0;
    const musicEnabled = body.musicEnabled ? 1 : 0;
    const globalInput = body.globalInputEnabled ? 1 : 0;

    await db
      .prepare(
        `INSERT INTO telemetry_daily
          (date, app_version, os, arch, locale, active_count, sync_enabled_count, music_enabled_count, global_input_count)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8)
         ON CONFLICT(date, app_version, os, arch, locale) DO UPDATE SET
          active_count = active_count + 1,
          sync_enabled_count = sync_enabled_count + excluded.sync_enabled_count,
          music_enabled_count = music_enabled_count + excluded.music_enabled_count,
          global_input_count = global_input_count + excluded.global_input_count`,
      )
      .bind(date, appVersion, os, arch, locale, syncEnabled, musicEnabled, globalInput)
      .run();

    return json({ ok: true, date }, 200, request);
  } catch (error) {
    return handleError(error, request);
  }
}
