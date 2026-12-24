import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLab } from './service.mjs';
import { mailTransport, valid } from './mail.mjs';

function fixture(t, provider = 'resend') {
  let now = Date.now(),
    token,
    otp,
    fail = false;
  const folder = mkdtempSync(join(tmpdir(), 'passport-real-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'accounts.json');
  const email = 'example@example.test',
    device = randomUUID();
  const messages = [];
  const transport = mailTransport(
    () => ({
      provider,
      key: 'stub',
      from: provider === 'brevo' ? 'passport@mail.zeromart.cc.cd' : 'sender@example.test',
    }),
    async (_url, options) => {
      const data = JSON.parse(options.body);
      const text = data.textContent ?? data.text;
      if (text?.includes('验证码为')) otp = text.match(/\d{6}/)[0];
      messages.push(data);
      return { ok: !fail, json: async () => (provider === 'brevo' ? { messageId: 'stub' } : { id: 'stub' }) };
    },
  );
  const run = createLab(path, () => now, transport);
  const call = async (op, body = {}) => {
    const result = await run(op, { device, email, ...body }, token);
    if (result.token) token = result.token;
    return result;
  };
  return {
    call,
    messages,
    otp: () => otp,
    advance: (ms) => (now += ms),
    fail: () => (fail = true),
    saved: () => readFileSync(path, 'utf8'),
    send: (kind = 'join') => call('send', { kind }),
    register: (value = otp) => call('join', { name: '<Nori>', zone: 'Asia/Singapore', otp: value }),
  };
}
test('real route rejects simulation, conceals challenges and consumes recovery once', async (t) => {
  const f = fixture(t);
  await assert.rejects(f.call('mail'));
  await assert.rejects(f.call('clock', { hours: 24 }));
  const response = await f.send();
  assert(!JSON.stringify(response).includes(f.otp()));
  assert(!f.saved().includes('"code"'));
  const first = await f.register();
  assert.equal(first.profile.dates.length, 1);
  const card = f.messages[1];
  assert(
    card.html.includes('&lt;Nori&gt;') && card.html.includes('#lab-recover') && card.attachments.length === 1,
  );
  assert(!JSON.stringify(card).includes(first.code));
  f.advance(61000);
  await f.send('recover');
  const otp = f.otp();
  const results = await Promise.allSettled([f.call('recover', { otp }), f.call('recover', { otp })]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  await assert.rejects(f.call('login', { code: first.code }), /badCode/);
  const visit = await f.call('visit', { visits: [Date.now() + 86400000] });
  assert.equal(visit.profile.dates.length, 1);
});
test('cooldown, five failures, expiry and hourly limit', async (t) => {
  const f = fixture(t);
  await f.send();
  await assert.rejects(f.send(), /rate/);
  for (let i = 1; i <= 5; i++) await assert.rejects(f.register('bad'), i === 5 ? /attempts/ : /otp/);
  await assert.rejects(f.register(), /otp/);
  f.advance(61000);
  await f.send();
  f.advance(600000);
  await assert.rejects(f.register(), /otp/);
  for (let i = 0; i < 3; i++) {
    f.advance(61000);
    await f.send();
  }
  f.advance(61000);
  await assert.rejects(f.send(), /rate/);
});
test('provider failure cannot authorize a code or silently lose the card', async (t) => {
  const f = fixture(t);
  f.fail();
  await assert.rejects(f.send(), /sendFailed/);
  await assert.rejects(f.register(), /otp/);
  const g = fixture(t);
  await g.send();
  g.fail();
  const result = await g.register();
  assert(result.notificationFailed && result.code);
});
test('no configuration and no echo fallback', async () => {
  const run = createLab(
    null,
    Date.now,
    mailTransport(
      () => null,
      () => {
        throw Error('unexpected network');
      },
    ),
  );
  await assert.rejects(
    run('send', { device: randomUUID(), kind: 'join', email: 'test@example.test' }),
    /unconfigured/,
  );
});
test('real rebind verifies both addresses, lost mailbox requires current code and notifies old address', async (t) => {
  const f = fixture(t);
  await f.send();
  const { code } = await f.register();
  f.advance(61000);
  await f.send('old');
  const old = f.otp();
  const next = 'second@example.test';
  await f.call('send', { kind: 'new', email: next });
  const otp = f.otp();
  await assert.rejects(f.call('change', { email: next, otp }), /otp/);
  const changed = await f.call('change', { email: next, otp, old });
  assert.equal(changed.profile.email, next);
  const email = 'third@example.test';
  await f.call('send', { kind: 'new', email });
  const lost = { email, otp: f.otp(), lost: true };
  await assert.rejects(f.call('change', lost), /badCode/);
  await f.call('change', { ...lost, code });
  assert.equal(f.messages.at(-1).to[0], next);
  const count = f.messages.length;
  f.advance(47 * 3600000);
  assert.equal((await f.call('visit')).profile.email, next);
  f.advance(3600000);
  assert.equal((await f.call('visit')).profile.email, email);
  assert.equal(f.messages.length, count);
});

test('only the official test sender is allowed under resend.dev', () => {
  const check = (from) => valid({ provider: 'resend', from, key: 're_fake_test_key' });
  assert(check('onboarding@resend.dev'));
  assert(check('sender@example.test'));
  for (const from of ['other@resend.dev', 'other@RESEND.DEV', 'onboarding@x.resend.dev'])
    assert.equal(check(from), false);
});

test('hot reload exposes only mail mode and uses test sender via stub', async () => {
  let auth = null;
  let calls = 0;
  const transport = mailTransport(
    () => auth,
    async (_, options) => {
      calls++;
      assert.equal(JSON.parse(options.body).from, 'TaenggeuPet <onboarding@resend.dev>');
      return { ok: true, json: async () => ({ id: 'stub' }) };
    },
  );
  const run = createLab(null, Date.now, transport);
  const device = randomUUID();
  const status = () => run('status', { device });
  assert.deepEqual(await status(), { offset: 0, configured: false, testMode: false });
  auth = { provider: 'resend', from: 'onboarding@resend.dev', key: 're_fake_test_key' };
  assert.deepEqual(await status(), { offset: 0, configured: true, testMode: true });
  await run('send', { device, kind: 'join', email: 'example@example.test' });
  auth.from = 'sender@example.test';
  assert.deepEqual(await status(), { offset: 0, configured: true, testMode: false });
  assert.equal(calls, 1);
});

test('Brevo registration and card use the verified sender and separate OTP from private code', async (t) => {
  const f = fixture(t, 'brevo');
  await f.send();
  const first = await f.register();
  assert.equal(f.messages.length, 2);
  const [otp, card] = f.messages;
  assert.match(otp.textContent, /验证码为 [0-9]{6}/);
  assert.deepEqual(card.sender, { name: '泰蛋通行证', email: 'passport@mail.zeromart.cc.cd' });
  assert.match(card.htmlContent, /&lt;Nori&gt;/);
  assert.doesNotMatch(card.htmlContent, /cid:/);
  assert.ok(!JSON.stringify(card).includes(first.code));
});
test('Brevo refuses Resend receipts and never retries another provider', async () => {
  const calls = [];
  const transport = mailTransport(
    () => ({ provider: 'brevo', key: 'stub', from: 'passport@mail.zeromart.cc.cd' }),
    async (url) => {
      calls.push(url);
      return Response.json({ id: 'wrong' });
    },
  );
  await assert.rejects(
    transport.send({ to: 'test@example.invalid', kind: 'join', otp: '123456' }),
    /sendFailed/,
  );
  assert.deepEqual(calls, ['https://api.brevo.com/v3/smtp/email']);
});
