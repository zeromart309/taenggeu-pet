// Dedicated coverage for the simplified passport API:
//   a) registration without a verification code (email optional yet validated when present)
//   b) legacy v0.8.0 client creation (no email) still works
//   c) recover: send code -> re-sign; old sessions die; code is single-use
//   d) card mail payload carries inline image attachments (attachment / inlineImage)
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
const PORTRAITS = path.resolve('site/public/passport-portraits');

function createD1Adapter(sqlite) {
  function makeStatement(sql, params = []) {
    return {
      sql,
      params,
      bind(...next) {
        return makeStatement(sql, next);
      },
      async first() {
        return sqlite.prepare(sql).get(...params) ?? null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        return { success: true, meta: sqlite.prepare(sql).run(...params) };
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
        for (const s of statements)
          out.push(await (s.sql.trim().startsWith('SELECT') ? s.all() : s.run()));
        sqlite.exec('COMMIT');
        return out;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function freshDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of fs.readdirSync('site/migrations').sort()) {
    if (file.endsWith('.sql'))
      sqlite.exec(fs.readFileSync(path.join('site/migrations', file), 'utf8'));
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
    DB: createD1Adapter(sqlite),
    SYNC_LOOKUP_SECRET: 'test-lookup-key-for-local-verification-only',
    SYNC_JWT_SECRET: 'test-secret-key-for-local-verification-only-32bytes',
    ALLOW_DEV_EMAIL_ECHO: 'false',
    MAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 'mock',
    RESEND_FROM: 'passport@mail.example.invalid',
    PORTRAIT_LOADER: (file) => fs.readFileSync(path.join(PORTRAITS, file)).toString('base64'),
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
    // Two mails expected: registration card only (no code mail was ever requested).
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

test('d) card mail carries the image card: attachments + inlineImage in the provider payload', async () => {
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
    assert.equal(body.subject, '泰蛋通行证 · 领证纪念卡');
    // Inline images (cid) via Brevo inlineImage.
    assert.ok(Array.isArray(body.inlineImage) && body.inlineImage.length === 3);
    const names = body.inlineImage.map((a) => a.name).sort();
    assert.deepEqual(names, [
      'classic-fresh-taenggeu.webp',
      'taenggeu-passport-card.png',
      'taenggeu-passport-card.svg',
    ]);
    const png = body.inlineImage.find((a) => a.name === 'taenggeu-passport-card.png');
    assert.equal(png.type, 'image/png');
    // PNG signature in base64: iVBORw0KGgo
    assert.ok(png.content.startsWith('iVBORw0KGgo'));
    const svg = body.inlineImage.find((a) => a.name === 'taenggeu-passport-card.svg');
    assert.equal(svg.type, 'image/svg+xml');
    assert.ok(Buffer.from(svg.content, 'base64').toString('utf8').includes('<svg'));
    const avatar = body.inlineImage.find((a) => a.name === 'classic-fresh-taenggeu.webp');
    assert.equal(avatar.type, 'image/webp');
    assert.ok(Buffer.from(avatar.content, 'base64').length > 1000);
    // Card HTML references the cid images and carries nickname/date/serial/no-login hint.
    assert.match(body.htmlContent, /cid:passportCard/);
    assert.match(body.htmlContent, /cid:portrait/);
    assert.match(body.htmlContent, /TaeyeonFan/);
    assert.match(body.htmlContent, /领证日/);
    assert.match(body.htmlContent, /纪念卡不能用于登录/);
    assert.match(body.htmlContent, /请妥善保存私密口令/);
    assert.ok(body.textContent.includes('TaeyeonFan'));
    // The card must never leak the passport code / password.
    assert.ok(!JSON.stringify(body).includes(data.passportCode));
    // Storage hygiene: the PNG is compact (compressed), not deliberate.
    assert.ok(png.content.length < 200_000);
    // No non-inline `attachment` array for the card-only mail.
    assert.equal(body.attachment, undefined);
  } finally {
    restore();
  }
});

test('c) recover: code mail, re-sign with a new passport, old sessions die, code is single-use', async () => {
  const sqlite = freshDb();
  const env = makeEnv(sqlite);
  const { mail, restore } = captureMail();
  try {
    const created = await createPassport(env, { email: 'recover@example.invalid' });
    assert.equal(created.status, 201);
    const original = await created.json();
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
    assert.equal(mail.length, 1); // only the registration card so far
    const sent = await recover({
      request: req('/api/passport/recover', 'POST', { email: 'recover@example.invalid' }),
      env,
    });
    assert.equal(sent.status, 200);
    assert.deepEqual(await sent.json(), { ok: true, expiresInSeconds: 600 });
    assert.equal(mail.length, 2);
    const recoverMail = mail[1].body;
    assert.equal(recoverMail.subject, '泰蛋通行证 · 恢复并重签口令');
    const code = recoverMail.html.match(/<strong>([0-9]{6})<\/strong>/)[1];
    // 60s cooldown: a second immediate request does not send another mail.
    const again = await recover({
      request: req('/api/passport/recover', 'POST', { email: 'recover@example.invalid' }),
      env,
    });
    assert.equal(again.status, 200);
    assert.equal(mail.length, 2);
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
      (await redeem({
        request: req('/api/passport/redeem', 'POST', {
          deviceId: 'dev_win_0002',
          passportCode: original.passportCode,
        }),
        env,
      })).status,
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
      (await refresh({
        request: req('/api/passport/refresh', 'POST', {
          userId: original.userId,
          deviceId: 'dev_win_0002',
          refreshToken: secondSession.refreshToken,
        }),
        env,
      })).status,
      401,
    );
    // the re-signed session works
    assert.equal(
      (await syncPost({ request: req('/api/sync', 'POST', { daily: {} }, next.accessToken), env }))
        .status,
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
    assert.equal(sqlite.prepare("SELECT consumed_at FROM email_codes WHERE purpose='recover'").get().consumed_at !== null, true);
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
      (await recover({
        request: req('/api/passport/recover', 'POST', { email: 'nope' }),
        env,
      })).status,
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
      (await recoverVerify({
        request: req('/api/passport/recover/verify', 'POST', {
          email: 'expiry@example.invalid',
          code: fresh,
          deviceId: 'dev_expiry_0001',
        }),
        env,
      })).status,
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
    sqlite.exec("DELETE FROM email_codes; DELETE FROM request_limits");
    mail.failNext = true;
    const failed = await send('join2@example.invalid');
    assert.equal(failed.status, 502);
    assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM email_codes').get().n, 0);
  } finally {
    restore();
  }
});
