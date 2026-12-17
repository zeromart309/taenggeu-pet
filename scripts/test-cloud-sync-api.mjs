import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { onRequestPost as telemetryPost } from '../site/functions/api/telemetry.js';
import { onRequestPost as passportCreate } from '../site/functions/api/passport/create.js';
import { onRequestPost as passportRedeem } from '../site/functions/api/passport/redeem.js';
import { onRequestPost as passportRefresh } from '../site/functions/api/passport/refresh.js';
import { onRequestPatch as passportProfile } from '../site/functions/api/passport/profile.js';
import { onRequestPost as syncPost } from '../site/functions/api/sync/index.js';
import { onRequestPost as emailSend } from '../site/functions/api/auth/email/send-code.js';
import { onRequestPost as emailVerify } from '../site/functions/api/auth/email/verify.js';
import { onRequestGet as eventsCatalog } from '../site/functions/api/events/catalog.js';
import { onRequestPost as eventsRedeem } from '../site/functions/api/events/redeem.js';
import { onRequestGet as publicProfileGet } from '../site/functions/api/u/[code].js';
import { sha256Hex } from '../site/functions/api/_lib/cloud.js';

const ORIGIN = 'https://taenggeu-pet.pages.dev';

function createD1Adapter(sqlite) {
  function makeStatement(sql, params = []) {
    return {
      sql,
      params,
      bind(...next) {
        return makeStatement(sql, next);
      },
      async first() {
        const stmt = sqlite.prepare(sql);
        return stmt.get(...params) ?? null;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        return { results: stmt.all(...params) };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...params);
        return { success: true, meta: info };
      },
    };
  }
  return {
    prepare(sql) {
      return makeStatement(sql);
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

function req(pathname, method, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request(new URL(pathname, ORIGIN), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

const sqlite = new DatabaseSync(':memory:');
const migration = fs.readFileSync(
  path.resolve('site/migrations/0001_cloud_sync.sql'),
  'utf8',
);
sqlite.exec(migration);

const env = {
  DB: createD1Adapter(sqlite),
  SYNC_JWT_SECRET: 'test-secret-key-for-local-verification-only-32bytes',
  ALLOW_DEV_EMAIL_ECHO: 'true',
};

// 1. Telemetry (M1)
{
  const res = await telemetryPost({
    request: req('/api/telemetry', 'POST', {
      date: '2026-12-17',
      appVersion: '0.7.0',
      os: 'macos',
      arch: 'arm64',
      locale: 'zh-CN',
      syncEnabled: true,
    }),
    env,
  });
  assert.equal(res.status, 200);
}

// 2. Passport Create + Redeem on Device 2 + Refresh (M2)
const createRes = await passportCreate({
  request: req('/api/passport/create', 'POST', {
    deviceId: 'dev_mac_0001',
    nickname: 'TaeyeonFan',
    platform: 'macos',
  }),
  env,
});
assert.equal(createRes.status, 201);
const dev1 = await createRes.json();
assert.match(dev1.passportCode, /^TAENG-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

const redeemRes = await passportRedeem({
  request: req('/api/passport/redeem', 'POST', {
    deviceId: 'dev_win_0002',
    passportCode: dev1.passportCode,
    platform: 'windows',
  }),
  env,
});
assert.equal(redeemRes.status, 200);
const dev2 = await redeemRes.json();
assert.equal(dev2.userId, dev1.userId);

const refreshRes = await passportRefresh({
  request: req('/api/passport/refresh', 'POST', {
    userId: dev2.userId,
    deviceId: 'dev_win_0002',
    refreshToken: dev2.refreshToken,
  }),
  env,
});
assert.equal(refreshRes.status, 200);
const dev2Refreshed = await refreshRes.json();
assert.notEqual(dev2Refreshed.refreshToken, dev2.refreshToken);

// 3. Multi-device Sync (M3): same day on Mac & Win -> peerDays summed without overwrite
const sync1 = await (
  await syncPost({
    request: req(
      '/api/sync',
      'POST',
      {
        daily: { '2026-12-17': { seconds: 100, keyPresses: 400, mouseClicks: 30 } },
        unlocked: { 'first-day': '2026-12-17' },
        collection: { 'sauna-yangmeori': 5000 },
        cloudProfile: {
          updatedAt: 1000,
          settings: { activePreset: 'weekend-taenggeu' },
          deskProfiles: [],
        },
      },
      dev1.accessToken,
    ),
    env,
  })
).json();
assert.deepEqual(sync1.peerDays, {});

const sync2 = await (
  await syncPost({
    request: req(
      '/api/sync',
      'POST',
      {
        daily: { '2026-12-17': { seconds: 250, keyPresses: 700, mouseClicks: 80 } },
        unlocked: { 'first-day': '2026-12-15' },
        collection: { 'sauna-yangmeori': 2000 },
      },
      dev2Refreshed.accessToken,
    ),
    env,
  })
).json();
assert.equal(sync2.peerDays['2026-12-17'].keyPresses, 400);
assert.equal(sync2.unlocked['first-day'], '2026-12-15');
assert.equal(sync2.collection['sauna-yangmeori'], 2000);
assert.equal(sync2.cloudProfile.settings.activePreset, 'weekend-taenggeu');

// 4. Optional Email Bind & 6-Digit Recovery (M4)
const bindSendRes = await (
  await emailSend({
    request: req(
      '/api/auth/email/send-code',
      'POST',
      { email: 'fan@example.com', purpose: 'bind' },
      dev1.accessToken,
    ),
    env,
  })
).json();
assert.match(bindSendRes.devCode, /^\d{6}$/);

const bindVerifyRes = await emailVerify({
  request: req(
    '/api/auth/email/verify',
    'POST',
    { email: 'fan@example.com', code: bindSendRes.devCode, purpose: 'bind' },
    dev1.accessToken,
  ),
  env,
});
assert.equal(bindVerifyRes.status, 200);

// 5. Events Catalog, Redeem Code & Public Profile Wall (M5)
const catRes = await (
  await eventsCatalog({
    request: req('/api/events/catalog', 'GET'),
    env,
  })
).json();
assert.ok(catRes.events.length >= 1);

const promoHash = await sha256Hex('event:TAENG0309');
sqlite
  .prepare(
    'INSERT INTO event_codes (code_hash, event_id, reward_id, achievement_id, max_uses, used_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
  .run(promoHash, 'taeyeon-bday', 'winter-collar', 'album-letter-to-myself', 100, 0, Date.now());

const promoRes = await (
  await eventsRedeem({
    request: req('/api/events/redeem', 'POST', { code: 'TAENG0309' }, dev1.accessToken),
    env,
  })
).json();
assert.equal(promoRes.ok, true);
assert.equal(promoRes.rewardId, 'winter-collar');

// Private by default -> 404
const wallHidden = await publicProfileGet({
  request: req(`/api/u/${dev1.shareCode}`, 'GET'),
  env,
  params: { code: dev1.shareCode },
});
assert.equal(wallHidden.status, 404);

// Enable public share -> 200 with summed stats across both devices
await passportProfile({
  request: req('/api/passport/profile', 'PATCH', { shareEnabled: true }, dev1.accessToken),
  env,
});
const wallRes = await (
  await publicProfileGet({
    request: req(`/api/u/${dev1.shareCode}`, 'GET'),
    env,
    params: { code: dev1.shareCode },
  })
).json();
assert.equal(wallRes.nickname, 'TaeyeonFan');
assert.equal(wallRes.stats.keyPresses, 1100);
assert.equal(wallRes.stats.seconds, 350);

console.log('ALL CLOUD SYNC API TESTS PASSED (M1-M5)');
