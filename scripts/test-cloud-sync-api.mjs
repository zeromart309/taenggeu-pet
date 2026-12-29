import { localAssets } from './passport/assets.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { onRequestPost as telemetryPost } from '../site/functions/api/telemetry.js';
import { onRequestPatch as updateIdentity, onRequestGet as getIdentity } from '../site/functions/api/passport/profile.js';
import { onRequestPost as sendCode } from '../site/functions/api/passport/send-code.js';
import { onRequestPost as passportCreate } from '../site/functions/api/passport/create.js';
import { onRequestPost as passportRedeem } from '../site/functions/api/passport/redeem.js';
import { onRequestPost as passportRefresh } from '../site/functions/api/passport/refresh.js';
import { onRequestPatch as passportProfile } from '../site/prototypes/passport/profile.js';
import { onRequestPost as syncPost } from '../site/functions/api/sync/index.js';
import { onRequestPost as emailSend } from '../site/prototypes/auth/email/send-code.js';
import { onRequestPost as emailVerify } from '../site/prototypes/auth/email/verify.js';
import { onRequestGet as eventsCatalog } from '../site/prototypes/events/catalog.js';
import { onRequestPost as eventsRedeem } from '../site/prototypes/events/redeem.js';
import { onRequestGet as publicProfileGet } from '../site/prototypes/u/[code].js';
import { normalizePassportCode, sha256Hex } from '../site/functions/api/_lib/cloud.js';

const ORIGIN = 'http://localhost';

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
        for (const s of statements) out.push(await (s.sql.trim().startsWith("SELECT") ? s.all() : s.run()));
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
for (const file of fs.readdirSync('site/migrations').sort()) {
  if (file.endsWith('.sql')) sqlite.exec(fs.readFileSync(path.join('site/migrations', file), 'utf8'));
}
const settings = {
  theme: 'dark', language: 'en', soundProfile: 'cream', keyboardLayout: '65',
  cameraPreset: 'classic-desk', customCameraOrbit: null, posture: 'sitting',
  activePreset: 'weekend-taenggeu', tints: {}, cursorSkinMode: 'preset', cursorPresetId: '',
  slots: { bodyFinish: null, shell: null, face: null, headwear: null, eyewear: null, keyboard: null },
};

const env = {
  DB: createD1Adapter(sqlite),
  SYNC_LOOKUP_SECRET: 'test-lookup-key-for-local-verification-only',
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
const registration = {
  ...env, ALLOW_DEV_EMAIL_ECHO: 'false',
  MAIL_PROVIDER: 'resend',
  RESEND_API_KEY: 'mock', RESEND_FROM: 'passport@mail.example.invalid',
  ASSETS: localAssets,
};
const email = 'test@example.invalid';
const mail = [];
let mailFailure = false;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(options.redirect, 'manual');
  if (mailFailure) return new Response(null, { status: 403 });
  mail.push(JSON.parse(options.body));
  return Response.json({ id: 'mock' });
};
const send = (config = registration) => sendCode({
  request: req('/api/passport/send-code', 'POST', { email }), env: config,
});
// New registration rule: nickname + email, NO code required (email not verified).
const register = (body = {}, config = registration) => passportCreate({
  request: req('/api/passport/create', 'POST', {
    deviceId: 'dev_mac_0001', nickname: 'TaeyeonFan', platform: 'macos', email, ...body,
  }), env: config,
});
assert.equal((await send(env)).status, 503);
assert.equal((await send({ ...registration, RESEND_FROM: 'onboarding@resend.dev' })).status, 503);
assert.equal((await register({ email: 'not-an-email' })).status, 400);
assert.equal((await register({ email: '' })).status, 201);
{
  const account = await (await register({ email: undefined, deviceId: 'dev_optional_01' })).json();
  assert.equal(account.emailState, 'none');
  assert.equal(account.cardSent, false);
  assert.equal(mail.length, 0);
  assert.equal(account.publicId, account.userId.slice(4).toUpperCase());
  const details = (token) => getIdentity({ request: req('/api/passport/profile', 'GET', undefined, token), env });
  const bind = (action, otp) => manage({
    request: req('/api/passport/manage', 'POST', {
      action, target: email, passportCode: account.passportCode, otp,
    }, account.accessToken), env: registration,
  });
  assert.equal((await bind('correctSend')).status, 200);
  const otp = mail.pop().html.match(/<strong>([0-9]{6})<\/strong>/)[1];
  assert.equal((await bind('correctVerify', otp === '000000' ? '000001' : '000000')).status, 422);
  assert.equal((await (await details(account.accessToken)).json()).emailState, 'none');
  const rotated = await (await bind('correctVerify', otp)).json();
  assert.notEqual(rotated.passportCode, account.passportCode);
  assert.equal((await details(account.accessToken)).status, 401);
  const verified = await (await details(rotated.accessToken)).json();
  assert.equal(verified.emailState, 'verified');
  assert.equal(verified.publicId, account.publicId);
  assert.equal(verified.createdAt, account.createdAt);
  sqlite.exec('DELETE FROM email_codes');
}
sqlite.exec('DELETE FROM devices; DELETE FROM users; DELETE FROM request_limits');
mailFailure = true;
assert.equal((await send()).status, 502);
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM email_codes').get().n, 0);
mailFailure = false;
assert.deepEqual(await (await send()).json(), { ok: true, expiresInSeconds: 600 });
assert.equal(mail.length, 1);
assert.match(mail[0].html, /<strong>[0-9]{6}<\/strong>/);
// Registration no longer requires the code; the mailed join code is not consumed either.
// Register WITHOUT any code: must succeed (no 422), card mail sent with the image payload.
const dev1Res = await register();
assert.equal(dev1Res.status, 201);
const dev1 = await dev1Res.json();
assert.equal(dev1.cardSent, true);
assert.equal(mail.length, 2);
const cardMail = mail[1];
assert.equal(dev1.emailState, 'unverified');
assert.equal(dev1.createdAt, Math.floor(sqlite.prepare('SELECT created_at FROM users').get().created_at / 1000));
assert.equal(dev1.publicId, dev1.userId.slice(4).toUpperCase());
assert.ok(cardMail.html.includes('#' + dev1.publicId));
// The join code issued before is still valid (registration no longer verifies emails).
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM email_codes WHERE purpose='join' AND consumed_at IS NULL").get().n, 1);
assert.ok(cardMail.html.includes('TaeyeonFan'));
assert.ok(!JSON.stringify(mail).includes(dev1.passportCode));
assert.ok(!JSON.stringify(dev1).includes(email));
assert.equal(sqlite.prepare('SELECT email_verified_at FROM users').get().email_verified_at, null);
assert.ok(sqlite.prepare('SELECT email FROM users').get().email.length > 10);
assert.equal(cardMail.attachments.length, 1);
assert.doesNotMatch(cardMail.html, /cid:/);
assert.ok(cardMail.attachments.some((a) => a.filename === 'taenggeu-passport-card.png'));
assert.ok(typeof cardMail.text === 'string' && cardMail.text.includes('TaeyeonFan'));
assert.ok(!JSON.stringify(cardMail).includes(dev1.passportCode));
// Duplicate email registration is rejected (email column stays unique).
assert.equal((await register()).status, 409);
// Two concurrent registrations for a fresh email: exactly one wins.
sqlite.exec('DELETE FROM request_limits');
const raceEmail = 'race@example.invalid';
const raced = await Promise.all([
  register({ email: raceEmail, deviceId: 'dev_race_0001' }),
  register({ email: raceEmail, deviceId: 'dev_race_0002' }),
]);
assert.deepEqual(raced.map((r) => r.status).sort(), [201, 409]);
sqlite.exec("DELETE FROM devices WHERE user_id IN (SELECT user_id FROM devices WHERE id LIKE 'dev_race_%')");
sqlite.exec("DELETE FROM users WHERE id NOT IN (SELECT user_id FROM devices)");
sqlite.exec('DELETE FROM request_limits');
globalThis.fetch = originalFetch;
sqlite.exec('DELETE FROM request_limits');
assert.match(dev1.passportCode, /^TAENG-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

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

// Profile-only requests must never seed progress or a settings revision.
const identity = (handler, method, body, token = dev1.accessToken) =>
  handler({request: req('/api/passport/profile', method, body, token), env});
assert.equal((await identity(updateIdentity, 'PATCH', { nickname:'  ' })).status, 400);
assert.equal((await identity(updateIdentity, 'PATCH', { portrait:'private-skin' })).status, 400);
const expectedIdentity = {
  userId: dev1.userId, nickname: 'Hazel', portrait: 'pingu-hood',
  publicId: dev1.publicId, createdAt: dev1.createdAt, emailState: 'unverified',
};
const patched = await identity(updateIdentity, 'PATCH', { nickname:'Hazel', portrait:'pingu-hood' });
assert.deepEqual(await patched.json(), expectedIdentity);
const followed=await identity(getIdentity, 'GET', undefined, dev2Refreshed.accessToken);
assert.deepEqual(await followed.json(), expectedIdentity);
assert.equal(sqlite.prepare('SELECT profile_updated_at AS rev FROM users').get().rev,0);
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM daily_usage').get().n,0);
await identity(updateIdentity,'PATCH',{nickname:'TaeyeonFan'});
assert.equal((await passportCreate({request:req('/','POST',{deviceId:'dev_blank_123',nickname:' '}),env})).status,400);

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
          updatedAt: 0,
          settings,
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
for (const result of [dev1, dev2, dev2Refreshed, sync1.user]) {
  for (const key of ['shareCode','shareEnabled','email']) assert.ok(!(key in result));
}
const prototypeShareCode = 'abcdefghjkmnpqrstuvw';
sqlite.prepare('UPDATE users SET share_code=? WHERE id=?').run(prototypeShareCode,dev1.userId);
const wallHidden = await publicProfileGet({
  request: req(`/api/u/${prototypeShareCode}`, 'GET'),
  env,
  params: { code: prototypeShareCode },
});
assert.equal(wallHidden.status, 404);

// Enable public share -> 200 with summed stats across both devices
await passportProfile({
  request: req('/api/passport/profile', 'PATCH', { shareEnabled: true }, dev1.accessToken),
  env,
});
const wallRes = await (
  await publicProfileGet({
    request: req(`/api/u/${prototypeShareCode}`, 'GET'),
    env,
    params: { code: prototypeShareCode },
  })
).json();
assert.equal(wallRes.nickname, 'TaeyeonFan');
assert.equal(wallRes.stats.keyPresses, 1100);
assert.equal(wallRes.stats.seconds, 350);

// Security and regression checks run only against the in-memory adapter.
const post = (handler, body, token, ip, origin) => {
  const request = req('/', 'POST', body, token);
  if (ip) request.headers.set('CF-Connecting-IP', ip);
  if (origin) request.headers.set('Origin', origin);
  return handler({ request, env });
};
for (const handler of [syncPost, passportProfile, eventsRedeem, emailSend, emailVerify]) {
  const res = await post(handler, { purpose: 'bind', email: 'fan@example.com', code: '123456' });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
}
assert.equal(normalizePassportCode(dev1.passportCode.toLowerCase().replaceAll('-', '')), dev1.passportCode);
for (const code of [prototypeShareCode, 'TAENG-AAAA-BBBB', 'TAENG-OOOO-0000-1111']) {
  assert.equal(normalizePassportCode(code), null);
  assert.equal((await post(passportRedeem, { deviceId: 'dev_test', passportCode: code })).status, 401);
}
const login = passportCode => ({ deviceId: 'dev_test', passportCode });
for (let i = 0; i < 6; i++) {
  const res = await post(passportRedeem, login('TAENG-AAAA-BBBB-CCCC'), null, '192.0.2.' + i);
  assert.equal(res.status, i < 5 ? 401 : 429);
  if (i === 5) assert.ok(Number(res.headers.get('Retry-After')) > 0);
}
for (let i = 0; i <= 20; i++) {
  const res = await post(passportRedeem, login('invalid-' + i), null, '192.0.2.42');
  assert.equal(res.status, i < 20 ? 401 : 429);
}
assert.equal((await post(passportRefresh, {
  deviceId: 'dev_win_0002', userId: dev2.userId, refreshToken: dev2.refreshToken,
})).status, 401);
assert.equal((await post(syncPost, {}, dev2.accessToken)).status, 401);
assert.equal((await post(emailVerify, {
  purpose: 'bind', email: 'fan@example.com', code: bindSendRes.devCode,
}, dev1.accessToken)).status, 400);
assert.equal(sqlite.prepare('SELECT email FROM users').get().email.includes('@'), false);
assert.equal((await (await post(eventsRedeem, { code: 'TAENG0309' }, dev1.accessToken)).json()).alreadyRedeemed, true);

const tele = { os: 'macos', arch: 'desktop', appVersion: '0.7.0', locale: 'system' };
for (const extra of [{ deviceId: 'dev_test' }, { syncEnabled: 1 }, { locale: 'unique' }]) {
  assert.equal((await post(telemetryPost, { ...tele, ...extra })).status, 400);
}
assert.equal((await post(telemetryPost, { data: '测'.repeat(400) })).status, 413);
env.SYNC_ALLOWED_ORIGINS = 'https://preview.example.org';
for (const origin of ['https://malicious.example.org', 'tauri://localhost', 'https://taenggeu.zeromart.cc.cd', 'https://taenggeu-pet.pages.dev', env.SYNC_ALLOWED_ORIGINS]) {
  const res = await post(telemetryPost, tele, null, null, origin);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin.includes('malicious') ? null : origin);
}
for (let i = 0; i <= 10; i++) {
  const res = await post(telemetryPost, tele, null, '192.0.2.99');
  assert.equal(res.status, i < 10 ? 200 : 429);
}
assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM request_limits WHERE bucket LIKE '%192.0.%'").get().n, 0);

const sync = async (body, token = dev1.accessToken) => {
  const res = await post(syncPost, body, token);
  assert.equal(res.status, 200);
  return res.json();
};
const desk = {
  id: 1, name: 'test', activePreset: settings.activePreset, slots: settings.slots, tints: {},
  cameraPreset: settings.cameraPreset, customCameraOrbit: null, keyboardLayout: '65', posture: 'sitting',
  scale: 1, petScale: 1, keyboardScale: 1, mouseScale: 1, mouseGap: 0, opacity: 1,
};
const profile = (updatedAt, deskProfiles) => ({ cloudProfile: { updatedAt, settings, deskProfiles } });
const portable=profile(sync1.cloudProfile.updatedAt,[desk]);
portable.cloudProfile.extra={pins:['first-day'],keyboardVolume:0.25,autostart:true,windowAnchor:[1250,8000],
  scale:1.25,cursorEnabled:true,clickThrough:false,albumNotice:false,waterMinutes:35,renderMode:'balanced'};

portable.cloudProfile.clocks={keyboardVolume:1234,autostart:5678};
portable.cloudProfile.looks=[{name:'Honey',presetId:'custom-1',slots:settings.slots,tints:{},bodyVariant:'regular'}];
const added = await sync(portable);
for(const key of ['extra','clocks','looks'])assert.deepEqual(added.cloudProfile[key],portable.cloudProfile[key]);
assert.deepEqual(added.cloudProfile.deskProfiles, [desk]);
// Device 2 reads a stale revision and receives all preferences, without system state.
const peerPreferences=await sync(profile(0,[]),dev2Refreshed.accessToken);
assert.deepEqual(peerPreferences.cloudProfile.extra,portable.cloudProfile.extra);
assert.equal(peerPreferences.cloudProfile.clocks.autostart,5678);
const deleted = await sync(profile(added.cloudProfile.updatedAt, []));
assert.ok(deleted.cloudProfile.updatedAt > added.cloudProfile.updatedAt);
for (const revision of [0, added.cloudProfile.updatedAt, Number.MAX_SAFE_INTEGER]) {
  const stale = await sync(profile(revision, [desk]), dev2Refreshed.accessToken);
  assert.deepEqual(stale.cloudProfile, deleted.cloudProfile);
}
const invalid = profile(0, []);
invalid.cloudProfile.settings = { ...settings, x: 0, scale: 2, skinDirectory: '/private', globalInputEnabled: true };
assert.equal((await post(syncPost, invalid, dev1.accessToken)).status, 400);
for (const daily of [{ '2026-12-17': { keyPresses: 400 } }, {}]) {
  const result = await sync({ daily });
  assert.equal(result.ownDays['2026-12-17'].keyPresses, 400);
  assert.equal(result.peerDays['2026-12-17'].keyPresses, 700);
  assert.equal(result.collection['sauna-yangmeori'], 2000);
}
await passportProfile({ request: req('/', 'PATCH', { shareEnabled: false }, dev1.accessToken), env });
assert.equal((await publicProfileGet({ request: req('/', 'GET'), params: { code: prototypeShareCode }, env })).status, 404);
sqlite.exec("UPDATE devices SET refreshed_at = 0 WHERE id = 'dev_win_0002'");
assert.equal((await post(passportRefresh, {
  deviceId: 'dev_win_0002', userId: dev2.userId, refreshToken: dev2Refreshed.refreshToken,
})).status, 401);
import { onRequestPost as manage } from '../site/functions/api/passport/manage.js';
let token = dev1.accessToken, passportCode = dev1.passportCode;
const action = (action, extra = {}) => post(manage, {action, passportCode, ...extra}, token);
assert.equal((await action('export',{passportCode:'bad'})).status,403);
assert.equal((await (await action('devices')).json()).devices.length,2);
const exported = await (await action('export')).json();
assert.ok(exported.daily.length >= 2);
assert.equal(exported.profile[0].portrait, 'pingu-hood');
assert.doesNotMatch(JSON.stringify(exported),/passport_hash|refresh_token|code_hash|passport_salt|passport_lookup/);
assert.equal((await action('revoke',{target:'dev_win_0002'})).status,200);
assert.equal((await post(syncPost,{},dev2Refreshed.accessToken)).status,401);
const login2 = async () => (await post(passportRedeem,{deviceId:'dev_win_0002',passportCode})).json();
const peer = await login2();
const rotated = await (await action('rotate')).json();
assert.ok(rotated.passportCode && rotated.accessToken);
assert.equal((await post(passportRedeem,login(passportCode))).status,401);
for (const old of [peer.accessToken,token]) assert.equal((await post(syncPost,{},old)).status,401);
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM devices').get().n,1);
token = rotated.accessToken;
passportCode = rotated.passportCode;
const clock = Date.now;
const midnight = (Math.floor(clock()/86400000)+1)*86400000;
Date.now = () => midnight-1000;
const fresh = await login2();
token = fresh.accessToken;
for(let i=0;i<5;i++) assert.equal((await post(syncPost,{automatic:true},token)).status,i<4?200:429);
assert.equal((await post(syncPost,{},token)).status,200);
Date.now = () => midnight;
assert.equal((await post(syncPost,{automatic:true},token)).status,200);
const tooMany = Object.fromEntries(Array.from({length:21},(_,i)=>['2026-01-'+String(i+1).padStart(2,'0'),{}]));
assert.equal((await post(syncPost,{daily:tooMany},token)).status,400);
delete tooMany['2026-01-21'];
assert.equal((await (await post(syncPost,{daily:tooMany},token)).json()).acceptedDays.length,20);
env.SYNC_BUDGET_PERCENT = 80;
assert.deepEqual(await (await post(telemetryPost,tele)).json(),{paused:true});
assert.deepEqual((await (await post(syncPost,{daily:{'2026-01-01':{},'2026-01-02':{}},localToday:'2026-01-02'},token)).json()).acceptedDays,['2026-01-02']);
env.SYNC_BUDGET_PERCENT = 100;
assert.equal((await post(syncPost,{automatic:true},token)).status,429);
assert.equal((await action('logoutAll')).status,200);
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM devices').get().n,0);
token = (await login2()).accessToken;
assert.equal((await action('delete')).status,400);
assert.equal((await action('delete',{confirmation:'DELETE'})).status,200);
// Join codes are no longer consumed by registration; expire any leftovers first.
sqlite.exec('DELETE FROM email_codes WHERE created_at < ?'.replace('?', String(Date.now() - 600000)));
for(const table of ['users','devices','daily_usage','collection','achievements','event_redemptions','email_codes'])
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM '+table).get().n,0,table);
Date.now = clock;
// Both sets of credentials present. Only the explicitly selected provider may receive requests.
sqlite.exec('DELETE FROM request_limits');
const brevo = { ...registration, MAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'mock-brevo' };
// Never forward a provider credential or code to a Location target.
const redirects = [];
assert.equal((await send({ ...brevo, MAIL_REQUEST: async (url, options) => {
  redirects.push([url, options.redirect]);
  return Response.redirect('https://other.invalid/mail', 307);
} })).status, 502);
assert.deepEqual(redirects, [['https://api.brevo.com/v3/smtp/email', 'manual']]);
sqlite.exec('DELETE FROM request_limits');
const requests = [];
globalThis.fetch = async (url, options) => {
  requests.push({ url, ...options, body: JSON.parse(options.body) });
  if (requests.length === 1) return new Response(null, { status: 403 });
  return Response.json({ messageId: 'mock-id' }, { status: 201 });
};
for (const provider of [undefined, 'other'])
  assert.equal((await send({ ...brevo, MAIL_PROVIDER: provider })).status, 503);
assert.equal((await send({ ...brevo, BREVO_API_KEY: '' })).status, 503);
assert.equal(requests.length, 0);
assert.equal((await send(brevo)).status, 502);
assert.equal(requests.length, 1);
assert.equal((await send(brevo)).status, 200);
assert.equal(requests.length, 2);
// Registration on Brevo: no code required; the welcome card uses a Brevo PNG attachment.
sqlite.exec('DELETE FROM request_limits');
const created = await register({}, brevo);
assert.equal(created.status, 201);
const account = await created.json();
assert.equal(account.cardSent, true);
assert.equal(requests.length, 3);
for (const { url, headers, body, redirect } of requests) {
  assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(headers['api-key'], 'mock-brevo');
  assert.equal(headers.Authorization, undefined);
  assert.equal(redirect, 'manual');
  assert.deepEqual(body.sender, { name: '泰蛋通行证', email: 'passport@mail.zeromart.cc.cd' });
  assert.deepEqual(body.to, [{ email }]);
  assert.ok(!JSON.stringify(body).includes(account.passportCode));
}
// Retired flags and even orphaned clocks remain invalid on the server.
{
  const retired = ['cursorKeepTextBeam', 'cursorRestoreOnQuit', 'albumMotion', 'albumSound'];
  for (const key of [...retired, 'unknown']) {
    for (const field of [{ extra: { [key]: true } }, { clocks: { [key]: 123 } }]) {
      const cloudProfile = { ...profile(0, []).cloudProfile, ...field };
      const response = await post(syncPost, { cloudProfile }, account.accessToken);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error, 'Invalid profile');
    }
  }
  sqlite.exec('DELETE FROM request_limits');
  // A stale upload receives the old snapshot. The upgraded client drops the
  // retired fields and writes back the remaining preferences at that revision.
  const extra = { albumNotice: false, cursorEnabled: true };
  const clocks = { albumNotice: 101, cursorEnabled: 102 };
  const old = { settings, deskProfiles: [], extra: { ...extra }, clocks: { ...clocks } };
  for (const key of retired) {
    old.extra[key] = true;
    old.clocks[key] = 100;
  }
  sqlite.prepare('UPDATE users SET profile_json=?,profile_updated_at=42 WHERE id=?')
    .run(JSON.stringify(old), account.userId);
  const upload = (updatedAt) => sync({ cloudProfile: {
    ...profile(updatedAt, []).cloudProfile, extra, clocks,
  } }, account.accessToken);
  const stale = await upload(0);
  assert.equal(stale.cloudProfile.updatedAt, 42);
  const clean = await upload(stale.cloudProfile.updatedAt);
  assert.ok(clean.cloudProfile.updatedAt > 42);
  const again = await upload(clean.cloudProfile.updatedAt);
  assert.deepEqual(again.cloudProfile.extra, extra);
  assert.deepEqual(again.cloudProfile.clocks, clocks);
  assert.equal(again.cloudProfile.updatedAt, clean.cloudProfile.updatedAt);
}
const cardBody = requests[2].body;
assert.match(cardBody.htmlContent, /TaeyeonFan/);
assert.ok(cardBody.textContent.includes('TaeyeonFan'));
assert.equal(cardBody.inlineImage, undefined);
assert.equal(cardBody.attachment.length, 1);
assert.equal(cardBody.attachment[0].name, 'taenggeu-passport-card.png');
assert.match(cardBody.attachment[0].content, /^iVBORw0KGgo/);
assert.doesNotMatch(cardBody.htmlContent, /cid:/);
assert.match(cardBody.htmlContent, /展示卡不能用于登录/);
assert.match(cardBody.htmlContent, /#/);
assert.match(cardBody.htmlContent, /领证日/);
// The join mail (requests[1]) stays a plain HTML/text code mail without inline images.
assert.equal(requests[1].body.inlineImage, undefined);
assert.match(requests[1].body.htmlContent, /<strong>[0-9]{6}<\/strong>/);
sqlite.exec('DELETE FROM devices; DELETE FROM users; DELETE FROM email_codes');
// Registration failure cases: card mail failure still yields a created account (cardSent=false).
sqlite.exec('DELETE FROM request_limits');
globalThis.fetch = async () => new Response(null, { status: 403 });
const partial = await register({});
assert.equal(partial.status, 201);
const issued = await partial.json();
assert.equal(issued.cardSent, false);
assert.ok(issued.passportCode);
assert.ok(!issued.accessToken === false);
globalThis.fetch = originalFetch;
console.log('ALL CLOUD SYNC API TESTS PASSED');
