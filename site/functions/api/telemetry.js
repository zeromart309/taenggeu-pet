import { configureCors, limit, handleError, json, optionsResponse, readJson, requireDb } from './_lib/cloud.js';

const flags = ['syncEnabled', 'musicEnabled', 'globalInputEnabled'];
const fields = new Set(['date', 'appVersion', 'os', 'arch', 'locale', ...flags]);

export async function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  configureCors(request, env);
  try {
    if (Number(env.SYNC_BUDGET_PERCENT) >= 80) return json({paused:true},200,request);
    const db = requireDb(env);
    const body = await readJson(request, 1024);
    const { appVersion, os, arch, locale } = body;
    const date = new Date().toISOString().slice(0, 10);
    if (Object.keys(body).some(key => !fields.has(key)) ||
        typeof appVersion !== 'string' || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(appVersion) ||
        !['macos','windows','web'].includes(os) ||
        !['desktop','arm64','x64','x86_64'].includes(arch) ||
        !['system','zh-CN','en','ja','ko'].includes(locale) ||
        flags.some(key => key in body && typeof body[key] !== 'boolean') ||
        ('date' in body && (typeof body.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)))) {
      return json({ error: 'Invalid telemetry' }, 400, request);
    }
    await limit(request, env, 'telemetry', 10);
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
