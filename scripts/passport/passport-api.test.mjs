// Dedicated coverage for the simplified passport API:
//   a) registration without a verification code (email optional yet validated when present)
//   b) legacy v0.8.0 client creation (no email) still works
//   c) recover: send code -> re-sign; old sessions die; code is single-use
//   d) standalone keepsake and fallback
import { codeScope } from '../../site/functions/api/_lib/reissue.js';
import { emailCodeHash } from '../../site/functions/api/_lib/otp.js';
import { database } from './pages.mjs';
import { localAssets } from './assets.mjs';
import { sendCard } from '../../site/functions/api/_lib/registration.js';
import { buildCardPng } from '../../site/functions/api/_lib/card.js';
import { onRequestPost as manage } from '../../site/functions/api/passport/manage.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { onRequestPost as create } from '../../site/functions/api/passport/create.js';
import { onRequestPost as sendCode } from '../../site/functions/api/passport/send-code.js';
import { onRequestPost as recover } from '../../site/functions/api/passport/recover/index.js';
import { onRequestPost as recoverVerify } from '../../site/functions/api/passport/recover/verify.js';
import { onRequestPost as redeem } from '../../site/functions/api/passport/redeem.js';
import { onRequestPost as refresh } from '../../site/functions/api/passport/refresh.js';
import { onRequestPost as syncPost } from '../../site/functions/api/sync/index.js';

const ORIGIN = 'http://localhost';
function freshDb(beforeUpgrade = false) {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of fs.readdirSync('site/migrations').sort()) {
    if (beforeUpgrade && file.startsWith('0005')) break;
    if (file.endsWith('.sql')) sqlite.exec(fs.readFileSync(path.join('site/migrations', file), 'utf8'));
  }
  return sqlite;
}

function req(pathname, method, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request(new URL(pathname, ORIGIN), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    ...(body !== undefined ? {} : {}),
  });
}

function makeEnv(sqlite, extra = {}) {
  return {
    DB: database(sqlite),
    SYNC_LOOKUP_SECRET: 'test-lookup-key-for-local-verification-only',
    SYNC_JWT_SECRET: 'test-secret-key-for-local-verification-only-32bytes',
    ALLOW_DEV_EMAIL_ECHO: 'false',
    MAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 'mock',
    RESEND_FROM: 'passport@mail.example.invalid',
    ASSETS: localAssets,
    ...extra,
  };
}

function captureMail() {
  const mail = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    mail.push({ url, headers: options.headers, body });
    if (mail.failNext) {
      mail.failNext = false;
      return new Response(null, { status: 403 });
    }
    return Response.json({ id: 'mock', messageId: 'mock' });
  };
  return { mail, restore: () => (globalThis.fetch = original) };
}

async function createPassport(env, body) {
  const request = req('/api/passport/create', 'POST', {
    deviceId: 'dev_mac_0001',
    nickname: 'TaeyeonFan',
    platform: 'macos',
    ...body,
  });
  return create({ request, env });
}

test('a) registration succeeds without a verification code; email required when present', async () => {
  const sqlite = freshDb();
  const env = makeEnv(sqlite);
  const { mail, restore } = captureMail();
  try {
    // Email missing entirely -> legacy path succeeds (case b covered below too).
    // Malformed email -> 400.
    assert.equal((await createPassport(env, { email: 'not-an-email' })).status, 400);
    // Valid email, NO code -> 201 (no 422, no Verification required).
    const res = await createPassport(env, { email: 'new@example.invalid' });
    assert.equal(res.status, 201);
    const data = await res.json();
    assert.match(data.passportCode, /^TAENG-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.equal(data.nickname, 'TaeyeonFan');
    assert.equal(data.cardSent, true);
    // No email verification recorded.
    assert.equal(sqlite.prepare('SELECT email_verified_at FROM users').get().email_verified_at, null);
    // Email is stored HMAC-hashed, never plaintext.
    assert.ok(!sqlite.prepare('SELECT email FROM users').get().email.includes('@'));
    // Duplicate email rejected; nickname validation still enforced.
    assert.equal((await createPassport(env, { email: 'new@example.invalid' })).status, 409);
    assert.equal((await createPassport(env, { email: 'x@example.invalid', nickname: ' ' })).status, 400);
    // One mail expected: registration card only (no code mail was ever requested).
    assert.equal(mail.length, 1);
  } finally {
    restore();
  }
});

test('b) legacy v0.8.0 client (no email) still creates an account', async () => {
  const sqlite = freshDb();
  const env = makeEnv(sqlite);
  const { mail, restore } = captureMail();
  try {
    const res = await createPassport(env, { email: undefined });
    assert.equal(res.status, 201);
    const data = await res.json();
    assert.ok(data.passportCode && data.accessToken && data.refreshToken);
    assert.equal(data.cardSent, false);
    assert.equal(sqlite.prepare('SELECT email FROM users').get().email, null);
    assert.equal(mail.length, 0);
    // The issued session is actually usable: sync accepts the access token.
    const synced = await syncPost({
      request: req('/api/sync', 'POST', { daily: {} }, data.accessToken),
      env,
    });
    assert.equal(synced.status, 200);
    // Login by passport code works too.
    const logged = await redeem({
      request: req('/api/passport/redeem', 'POST', {
        deviceId: 'dev_win_0002',
        passportCode: data.passportCode,
      }),
      env,
    });
    assert.equal(logged.status, 200);
  } finally {
    restore();
  }
});

test('a2) email registration does not depend on a configured mail channel', async () => {
  const sqlite = freshDb();
  const env = makeEnv(sqlite, { MAIL_PROVIDER: undefined, RESEND_API_KEY: undefined });
  const res = await createPassport(env, { email: 'nomail@example.invalid' });
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.cardSent, false);
  assert.ok(data.passportCode);
  assert.ok(sqlite.prepare('SELECT email FROM users').get().email !== null);
});

test('d) Brevo carries a standalone PNG without login details', async () => {
  const sqlite = freshDb();
  const env = makeEnv(sqlite, {
    MAIL_PROVIDER: 'brevo',
    BREVO_API_KEY: 'brevo-mock-key',
  });
  const { mail, restore } = captureMail();
  try {
    const res = await createPassport(env, { email: 'card@example.invalid' });
    assert.equal(res.status, 201);
    const data = await res.json();
    assert.equal(mail.length, 1);
    const { url, headers, body } = mail[0];
    assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(headers['api-key'], 'brevo-mock-key');
    assert.equal(body.sender.email, 'passport@mail.zeromart.cc.cd');
    assert.equal(body.subject, '泰蛋通行证 · 展示卡');
    assert.equal(body.inlineImage, undefined);
    assert.equal(body.attachment.length, 1);
    assert.deepEqual(Object.keys(body.attachment[0]).sort(), ['content', 'name']);
    assert.equal(body.attachment[0].name, 'taenggeu-passport-card.png');
    const png = Buffer.from(body.attachment[0].content, 'base64');
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), 1272);
    assert.equal(png.readUInt32BE(20), 800);
    assert.doesNotMatch(body.htmlContent, /cid:|<img/);
    assert.match(body.htmlContent, /TaeyeonFan/);
    assert.match(body.htmlContent, /领证日/);
    assert.match(body.htmlContent, /展示卡不能用于登录/);
    assert.match(body.htmlContent, /请妥善保存私密口令/);
    assert.ok(body.textContent.includes('TaeyeonFan'));
    // The card must never leak the passport code / password.
    assert.ok(!JSON.stringify(body).includes(data.passportCode));
    for (const secret of [data.accessToken, data.refreshToken, data.userId])
      assert.ok(!JSON.stringify(body).includes(secret));
  } finally {
    restore();
  }
});

function confirmRequest(env, session, target, otp) {
  const action = otp === undefined ? 'confirmSend' : 'confirmVerify';
  return manage({
    request: req('/api/passport/manage', 'POST', {
      action, target, otp, passportCode: session.passportCode,
    }, session.accessToken),
    env,
  });
}

async function confirmAddress(env, session, target, mail) {
  assert.equal((await confirmRequest(env, session, target)).status, 200);
  const otp = mail.at(-1).body.html.match(/<strong>([0-9]{6})/)[1];
  assert.equal((await confirmRequest(env, session, target, otp)).status, 200);
}

test('c) recover: code mail, re-sign with a new passport, old sessions die, code is single-use', async () => {
  const sqlite = freshDb();
  const env = makeEnv(sqlite);
  const { mail, restore } = captureMail();
  try {
    const created = await createPassport(env, { email: 'recover@example.invalid' });
    assert.equal(created.status, 201);
    const original = await created.json();
    await confirmAddress(env, original, 'recover@example.invalid', mail);
    // Register a second device session via redeem so we have two live sessions.
    const second = await redeem({
      request: req('/api/passport/redeem', 'POST', {
        deviceId: 'dev_win_0002',
        passportCode: original.passportCode,
        platform: 'windows',
      }),
      env,
    });
    assert.equal(second.status, 200);
    const secondSession = await second.json();
    assert.equal(secondSession.userId, original.userId);
    // Both sessions work before recovery.
    for (const token of [original.accessToken, secondSession.accessToken]) {
      assert.equal(
        (await syncPost({ request: req('/api/sync', 'POST', { daily: {} }, token), env })).status,
        200,
      );
    }
    // ---- Step 1: request the recover code (unknown addresses get accepted silently).
    const unknown = await recover({
      request: req('/api/passport/recover', 'POST', { email: 'nobody@example.invalid' }),
      env,
    });
    assert.equal(unknown.status, 200);
    assert.deepEqual(await unknown.json(), { ok: true, expiresInSeconds: 600 });
    assert.equal(mail.length, 2); // card and confirmation only
    const sent = await recover({
      request: req('/api/passport/recover', 'POST', { email: 'recover@example.invalid' }),
      env,
    });
    assert.equal(sent.status, 200);
    assert.deepEqual(await sent.json(), { ok: true, expiresInSeconds: 600 });
    assert.equal(mail.length, 3);
    const recoverMail = mail[2].body;
    assert.equal(recoverMail.subject, '泰蛋通行证 · 恢复并重签口令');
    const code = recoverMail.html.match(/<strong>([0-9]{6})<\/strong>/)[1];
    // 60s cooldown: a second immediate request does not send another mail.
    const again = await recover({
      request: req('/api/passport/recover', 'POST', { email: 'recover@example.invalid' }),
      env,
    });
    assert.equal(again.status, 200);
    assert.equal(mail.length, 3);
    // ---- Step 2: verify with the code -> new passport + new tokens.
    const badCode = '000000' === code ? '111111' : '000000';
    const wrong = await recoverVerify({
      request: req('/api/passport/recover/verify', 'POST', {
        email: 'recover@example.invalid',
        code: badCode,
        deviceId: 'dev_resign_0003',
      }),
      env,
    });
    assert.equal(wrong.status, 401);
    // The wrong attempt bumped attempts but did not consume the row.
    assert.equal(
      sqlite.prepare("SELECT attempts FROM email_codes WHERE purpose='recover'").get().attempts,
      1,
    );
    const verified = await recoverVerify({
      request: req('/api/passport/recover/verify', 'POST', {
        email: 'recover@example.invalid',
        code,
        deviceId: 'dev_resign_0003',
        platform: 'linux',
      }),
      env,
    });
    assert.equal(verified.status, 200);
    const next = await verified.json();
    assert.deepEqual(Object.keys(next).sort(), [
      'accessToken',
      'nickname',
      'passportCode',
      'refreshToken',
      'userId',
    ]);
    assert.equal(next.userId, original.userId);
    assert.equal(next.nickname, original.nickname);
    assert.notEqual(next.passportCode, original.passportCode);
    assert.notEqual(next.accessToken, original.accessToken);
    // old passport code is dead
    assert.equal(
      (
        await redeem({
          request: req('/api/passport/redeem', 'POST', {
            deviceId: 'dev_win_0002',
            passportCode: original.passportCode,
          }),
          env,
        })
      ).status,
      401,
    );
    // both previous sessions (access tokens) are revoked
    for (const token of [original.accessToken, secondSession.accessToken]) {
      assert.equal(
        (await syncPost({ request: req('/api/sync', 'POST', { daily: {} }, token), env })).status,
        401,
      );
    }
    // old device refresh session is gone
    assert.equal(
      (
        await refresh({
          request: req('/api/passport/refresh', 'POST', {
            userId: original.userId,
            deviceId: 'dev_win_0002',
            refreshToken: secondSession.refreshToken,
          }),
          env,
        })
      ).status,
      401,
    );
    // the re-signed session works
    assert.equal(
      (await syncPost({ request: req('/api/sync', 'POST', { daily: {} }, next.accessToken), env })).status,
      200,
    );
    // only the re-signed device remains
    assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM devices').get().n, 1);
    assert.equal(sqlite.prepare('SELECT id FROM devices').get().id, 'dev_resign_0003');
    // code is single-use: replay fails and changes nothing
    const replay = await recoverVerify({
      request: req('/api/passport/recover/verify', 'POST', {
        email: 'recover@example.invalid',
        code,
        deviceId: 'dev_resign_0004',
      }),
      env,
    });
    assert.equal(replay.status, 401);
    assert.equal(
      sqlite.prepare("SELECT consumed_at FROM email_codes WHERE purpose='recover'").get().consumed_at !==
        null,
      true,
    );
    // the new passport code lets the user sign in on another device
    const login2 = await redeem({
      request: req('/api/passport/redeem', 'POST', {
        deviceId: 'dev_win_0005',
        passportCode: next.passportCode,
      }),
      env,
    });
    assert.equal(login2.status, 200);
  } finally {
    restore();
  }
});

test('recover rejects malformed/missing codes and unknown emails without leaking existence', async () => {
  const sqlite = freshDb();
  const env = makeEnv(sqlite);
  const { restore } = captureMail();
  try {
    const created = await createPassport(env, { email: 'exists@example.invalid' });
    assert.equal(created.status, 201);
    // Unknown email -> same accepted shape, verify later 401.
    const unknownSend = await recover({
      request: req('/api/passport/recover', 'POST', { email: 'ghost@example.invalid' }),
      env,
    });
    assert.deepEqual(await unknownSend.json(), { ok: true, expiresInSeconds: 600 });
    const unknownVerify = await recoverVerify({
      request: req('/api/passport/recover/verify', 'POST', {
        email: 'ghost@example.invalid',
        code: '123456',
        deviceId: 'dev_ghost_0001',
      }),
      env,
    });
    assert.equal(unknownVerify.status, 401);
    // Missing/invalid code shape -> 422.
    for (const code of [undefined, '', '12', 'abcdef', 12345]) {
      const res = await recoverVerify({
        request: req('/api/passport/recover/verify', 'POST', {
          email: 'exists@example.invalid',
          code,
          deviceId: 'dev_ghost_0001',
        }),
        env,
      });
      assert.equal(res.status, 422, String(code));
    }
    // Invalid email -> 400.
    assert.equal(
      (
        await recover({
          request: req('/api/passport/recover', 'POST', { email: 'nope' }),
          env,
        })
      ).status,
      400,
    );
  } finally {
    restore();
  }
});

test('recover code expires after 10 minutes and after 5 wrong attempts', async () => {
  const sqlite = freshDb();
  const env = makeEnv(sqlite);
  const { mail, restore } = captureMail();
  const clock = Date.now;
  try {
    const created = await createPassport(env, { email: 'expiry@example.invalid' });
    assert.equal(created.status, 201);
    await confirmAddress(env, await created.json(), 'expiry@example.invalid', mail);
    await recover({
      request: req('/api/passport/recover', 'POST', { email: 'expiry@example.invalid' }),
      env,
    });
    const code = mail.at(-1).body.html.match(/<strong>([0-9]{6})<\/strong>/)[1];
    // Advance past expiry.
    Date.now = () => clock() + 11 * 60 * 1000;
    const expired = await recoverVerify({
      request: req('/api/passport/recover/verify', 'POST', {
        email: 'expiry@example.invalid',
        code,
        deviceId: 'dev_expiry_0001',
      }),
      env,
    });
    assert.equal(expired.status, 401);
    // A fresh code, then five wrong attempts kill it.
    Date.now = clock;
    sqlite.exec('DELETE FROM request_limits');
    sqlite.exec("DELETE FROM email_codes WHERE purpose='recover'");
    await recover({
      request: req('/api/passport/recover', 'POST', { email: 'expiry@example.invalid' }),
      env,
    });
    const fresh = mail.at(-1).body.html.match(/<strong>([0-9]{6})<\/strong>/)[1];
    const wrong = fresh === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const res = await recoverVerify({
        request: req('/api/passport/recover/verify', 'POST', {
          email: 'expiry@example.invalid',
          code: wrong,
          deviceId: 'dev_expiry_0001',
        }),
        env,
      });
      assert.equal(res.status, 401, `attempt ${i + 1}`);
    }
    // Correct code no longer works after 5 failures.
    assert.equal(
      (
        await recoverVerify({
          request: req('/api/passport/recover/verify', 'POST', {
            email: 'expiry@example.invalid',
            code: fresh,
            deviceId: 'dev_expiry_0001',
          }),
          env,
        })
      ).status,
      401,
    );
  } finally {
    Date.now = clock;
    restore();
  }
});

test('send-code keeps its accepted shape and cooldown on the shared OTP core', async () => {
  const sqlite = freshDb();
  const env = makeEnv(sqlite);
  const { mail, restore } = captureMail();
  try {
    const send = (address = 'join@example.invalid') =>
      sendCode({ request: req('/api/passport/send-code', 'POST', { email: address }), env });
    const first = await send();
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { ok: true, expiresInSeconds: 600 });
    assert.equal(mail.length, 1);
    assert.equal(mail[0].body.subject, '泰蛋通行证 · 注册验证码');
    assert.match(mail[0].body.html, /<strong>[0-9]{6}<\/strong>/);
    // Cooldown: second call within 60s is accepted but sends nothing.
    const second = await send();
    assert.equal(second.status, 200);
    assert.equal(mail.length, 1);
    // Code rows are HMAC hashes, never the plain 6 digits.
    const row = sqlite.prepare('SELECT * FROM email_codes').get();
    assert.ok(row.code_hash.length >= 32);
    assert.ok(!JSON.stringify(row).includes(mail[0].body.html.match(/<strong>([0-9]{6})<\/strong>/)[1]));
    // Delivery failure cleans up the reserved row and reports 502.
    sqlite.exec('DELETE FROM email_codes; DELETE FROM request_limits');
    mail.failNext = true;
    const failed = await send('join2@example.invalid');
    assert.equal(failed.status, 502);
    assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM email_codes').get().n, 0);
  } finally {
    restore();
  }
});

test('same millisecond concurrent recovery and replay leave exactly the winning session', async (t) => {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const sqlite = freshDb();
  const env = makeEnv(sqlite);
  const { mail, restore } = captureMail();
  t.after(restore);
  const email = 'race@example.invalid';
  const original = await (await createPassport(env, { email })).json();
  await confirmAddress(env, original, email, mail);
  await recover({ request: req('/api/passport/recover', 'POST', { email }), env });
  const code = mail.at(-1).body.html.match(/<strong>(\d{6})/)[1];
  const issue = (deviceId) =>
    recoverVerify({ request: req('/api/passport/recover/verify', 'POST', { email, code, deviceId }), env });
  const devices = ['dev_race_01', 'dev_race_02'];
  const results = await Promise.all(devices.map(issue));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
  const winner = results.findIndex((r) => r.ok);
  const session = await results[winner].json();
  const snapshot = () =>
    ['devices', 'users', 'email_codes'].map((table) => sqlite.prepare('SELECT * FROM ' + table).all());
  const before = snapshot();
  assert.deepEqual(
    before[0].map((d) => d.id),
    [devices[winner]],
  );
  assert.equal((await issue('dev_race_03')).status, 401);
  assert.deepEqual(snapshot(), before);
  assert.equal(
    (await syncPost({ request: req('/api/sync', 'POST', { daily: {} }, session.accessToken), env })).status,
    200,
  );
  assert.equal(
    (
      await redeem({
        request: req('/api/passport/redeem', 'POST', {
          deviceId: 'dev_race_04',
          passportCode: session.passportCode,
        }),
        env,
      })
    ).status,
    200,
  );
});

test('correction needs session, current private code and owner-bound new OTP, then revokes old credentials', async (t) => {
  const sqlite = freshDb();
  const env = makeEnv(sqlite);
  const { mail, restore } = captureMail();
  t.after(restore);
  const old = 'typo@example.invalid',
    target = 'fixed@example.invalid';
  const first = await (await createPassport(env, { email: old })).json();
  const other = await (
    await createPassport(env, { email: 'other@example.invalid', deviceId: 'dev_other_01' })
  ).json();
  const send = (email) => recover({ request: req('/api/passport/recover', 'POST', { email }), env });
  const otp = () => mail.at(-1).body.html.match(/<strong>(\d{6})/)[1];
  const recoverWith = (email, code) =>
    recoverVerify({
      request: req('/api/passport/recover/verify', 'POST', { email, code, deviceId: 'dev_fixed_01' }),
      env,
    });
  const correct = (session, action, body = {}) =>
    manage({
      request: req(
        '/api/passport/manage',
        'POST',
        { action, passportCode: session.passportCode, target, ...body },
        session.accessToken,
      ),
      env,
    });
  await confirmAddress(env, first, old, mail);
  await send(old);
  const previous = otp();
  assert.equal((await correct({}, 'correctSend')).status, 401);
  assert.equal((await correct(first, 'correctSend', { passportCode: other.passportCode })).status, 403);
  assert.equal((await correct(first, 'correctSend', { target: 'other@example.invalid' })).status, 409);
  assert.equal((await correct(first, 'correctSend')).status, 200);
  const value = otp();
  assert.equal((await correct(other, 'correctVerify', { otp: value })).status, 422);
  assert.equal(
    (await correct(first, 'correctVerify', { otp: value === '123456' ? '654321' : '123456' })).status,
    422,
  );
  const before = mail.length;
  const result = await correct(first, 'correctVerify', { otp: value });
  assert.equal(result.status, 200);
  const fixed = await result.json();
  assert.equal(fixed.userId, first.userId);
  assert.equal(mail.length, before);
  assert.equal((await correct(first, 'resendCard')).status, 401);
  assert.equal((await correct(fixed, 'resendCard', { target: old })).status, 403);
  assert.equal(mail.length, before);
  assert.equal((await (await correct(fixed, 'resendCard')).json()).cardSent, true);
  assert.equal(mail.length, before + 1);
  assert.equal(mail.at(-1).body.to[0],target);
  assert.equal(mail.at(-1).body.attachments[0].filename,'taenggeu-passport-card.png');
  assert.ok(!JSON.stringify(mail).includes(fixed.passportCode));
  assert.notEqual(fixed.passportCode, first.passportCode);
  assert.equal((await correct(first, 'correctVerify', { otp: value })).status, 401);
  assert.equal((await correct(fixed, 'devices')).status, 200);
  assert.equal((await recoverWith(old, previous)).status, 401);
  const count = mail.length;
  await send(old);
  assert.equal(mail.length, count);
  assert.equal(
    (
      await redeem({
        request: req('/api/passport/redeem', 'POST', {
          deviceId: 'dev_fixed_02',
          passportCode: first.passportCode,
        }),
        env,
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await refresh({
        request: req('/api/passport/refresh', 'POST', {
          deviceId: 'dev_mac_0001',
          userId: first.userId,
          refreshToken: first.refreshToken,
        }),
        env,
      })
    ).status,
    401,
  );
  await send(target);
  assert.equal(mail.length, count + 1);
  assert.equal((await recoverWith(target, otp())).status, 200);
});

test('Chinese glyphs and portrait pixels affect the saved PNG', async () => {
  const draw = (nickname, portrait) =>
    buildCardPng({ ASSETS: localAssets }, { nickname, portrait, issued: '2026-12-24', serial: 'A1234567' });
  const base = await draw('泰蛋');
  assert.ok(base !== (await draw('你好')));
  assert.ok(base !== (await draw('泰蛋', 'pingu-hood')));
});

test('missing assets degrade to escaped HTML and text without broken image references', async (t) => {
  const env = makeEnv(freshDb(), {
    ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
    MAIL_PROVIDER: 'brevo',
    BREVO_API_KEY: 'mock',
  });
  const { mail, restore } = captureMail();
  t.after(restore);
  const response = await createPassport(env, {
    email: 'fallback@example.invalid',
    nickname: '<b>安安</b>',
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).cardSent, false);
  const body = mail[0].body;
  assert.match(body.htmlContent, /图片未生成/);
  assert.equal(body.attachment, undefined);
  assert.doesNotMatch(body.htmlContent, /cid:|<img|<b>|附件/);
  assert.match(body.htmlContent, /&lt;b&gt;安安/);
  assert.match(body.textContent, /公开编号/);
});

test('reject mistyped 163 domain before persisting or sending', async t => {
  const db = freshDb();
  const {mail,restore} = captureMail();
  t.after(restore);
  assert.equal((await createPassport(makeEnv(db),{email:'test@163.CIN'})).status,400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n,0);
  assert.equal(mail.length,0);
});

test('a pasted address or login code never becomes the display name in mail or PNG', async t => {
  const env = makeEnv(freshDb(), { MAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'mock' });
  const { mail, restore } = captureMail();
  t.after(restore);
  for (const nickname of ['Taenggeu', 'wrong@example.invalid', 'TAENG-ABCD-EFGH-JKLM']) {
    await sendCard(env, 'recipient@example.invalid', nickname, 'usr_DEMO2026', 0);
  }
  for (const { body } of mail.slice(1)) {
    assert.equal(body.htmlContent, mail[0].body.htmlContent);
    assert.equal(body.textContent, mail[0].body.textContent);
    assert.ok(body.attachment[0].content === mail[0].body.attachment[0].content);
  }
});

for (const legacy of [false, true]) {
  test(`confirmation preserves credentials and rejects legacy recovery (upgrade=${legacy})`, async (t) => {
    const sqlite = freshDb(legacy);
    const env = makeEnv(sqlite);
    const { mail, restore } = captureMail();
    t.after(restore);
    const email = 'member@example.invalid';
    const other = 'unknown@example.invalid';
    const session = await (await createPassport(env, { email })).json();
    const user = () => sqlite.prepare('SELECT * FROM users').get();
    const devices = () => sqlite.prepare('SELECT * FROM devices').all();
    const before = devices();
    const oldHash = await emailCodeHash('recover', user().email, '123456', env, codeScope(user()));
    sqlite.prepare(`INSERT INTO email_codes(id,email,purpose,code_hash,expires_at,created_at)
      VALUES('legacy',?,'recover',?,?,?)`).run(user().email, oldHash, Date.now() + 300000, Date.now() - 70000);
    if (legacy) {
      sqlite.exec("UPDATE users SET email_verified_at=123, profile_json='{\"saved\":true}'");
      const previous = user();
      sqlite.exec(fs.readFileSync('site/migrations/0005_email_verification_source.sql', 'utf8'));
      assert.deepEqual({ ...user() }, { ...previous, email_verification_source: null });
    }
    const original = user();
    const send = (email) => recover({ request: req('/api/passport/recover', 'POST', { email }), env });
    const verify = (email, code) => recoverVerify({
      request: req('/api/passport/recover/verify', 'POST', { email, code, deviceId: 'dev_recovery_1' }), env,
    });
    for (const target of [email, other]) {
      const sent = await send(target);
      assert.equal(sent.status, 200);
      assert.deepEqual(await sent.json(), { ok: true, expiresInSeconds: 600 });
      const failed = await verify(target, '123456');
      assert.equal(failed.status, 401);
      assert.deepEqual(await failed.json(), { error: 'Invalid or expired code' });
    }
    assert.equal((await confirmRequest(env, {}, email)).status, 401);
    assert.equal((await confirmRequest(env, { ...session, passportCode: '' }, email)).status, 403);
    assert.equal((await confirmRequest(env, session, other)).status, 422);
    assert.equal(mail.length, 1);
    assert.equal((await confirmRequest(env, session, email)).status, 200);
    const otp = mail.at(-1).body.html.match(/<strong>([0-9]{6})/)[1];
    assert.equal((await verify(email, otp)).status, 401);
    const confirm = () => confirmRequest(env, session, email, otp);
    const results = await Promise.all([confirm(), confirm()]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 422]);
    assert.equal(user().email_verification_source, 'confirm');
    assert.equal(user().passport_lookup, original.passport_lookup);
    assert.equal(user().profile_json, original.profile_json);
    assert.deepEqual(devices(), before);
    assert.equal((await verify(email, '123456')).status, 401);
    assert.equal((await syncPost({ request: req('/api/sync', 'POST', { daily: {} }, session.accessToken), env })).status, 200);
    sqlite.exec('DELETE FROM request_limits'); // Isolate the next race from the earlier shared IP budget.
    assert.equal((await send(email)).status, 200);
    const recovery = mail.at(-1).body.html.match(/<strong>([0-9]{6})/)[1];
    // Simulate loss of trust after the SELECT but immediately before atomic consumption.
    const batch = env.DB.batch;
    env.DB.batch = (statements) => {
      sqlite.exec('UPDATE users SET email_verification_source=NULL');
      return batch(statements);
    };
    assert.equal((await verify(email, recovery)).status, 401);
    assert.equal(user().passport_lookup, original.passport_lookup);
    env.DB.batch = batch;
    sqlite.exec("UPDATE users SET email_verification_source='confirm'");
    assert.equal((await verify(email, recovery)).status, 200);
    assert.equal(user().email_verification_source, 'confirm');
  });
}

for (const [change, mutation] of [
  ['revoked session', 'DELETE FROM devices'],
  ['changed address', "UPDATE users SET email='changed'"],
  ['rotated credentials', "UPDATE users SET passport_lookup='changed'"],
]) {
  test('confirmation rechecks ownership before consuming the OTP with ' + change, async (t) => {
    const sqlite = freshDb();
    const env = makeEnv(sqlite);
    const { mail, restore } = captureMail();
    t.after(restore);
    const email = 'race-confirm@example.invalid';
    const session = await (await createPassport(env, { email })).json();
    assert.equal((await confirmRequest(env, session, email)).status, 200);
    const otp = mail.at(-1).body.html.match(/<strong>([0-9]{6})/)[1];
    const batch = env.DB.batch;
    env.DB.batch = (statements) => {
      sqlite.exec(mutation);
      return batch(statements);
    };
    assert.equal((await confirmRequest(env, session, email, otp)).status, 422);
    assert.equal(sqlite.prepare('SELECT email_verification_source FROM users').get().email_verification_source, null);
    assert.equal(sqlite.prepare("SELECT consumed_at FROM email_codes WHERE purpose='confirm'").get().consumed_at, null);
  });
}
