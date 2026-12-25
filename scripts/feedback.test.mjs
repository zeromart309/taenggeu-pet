import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { database } from './passport/pages.mjs';
import { onRequestGet, onRequestPost } from '../site/functions/api/feedback.js';

const origin = 'https://example.test';
function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const file of readdirSync('site/migrations').sort()) {
    if (file.endsWith('.sql')) db.exec(readFileSync('site/migrations/' + file, 'utf8'));
  }
  const mails = [];
  const env = {
    DB: database(db),
    SYNC_LOOKUP_SECRET: 'a'.repeat(32),
    TURNSTILE_SITE_KEY: 'public-key', TURNSTILE_SECRET_KEY: 'private-key',
    TURNSTILE_REQUEST: async (url, options) => {
      assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
      assert.equal(options.redirect, 'manual');
      assert.equal(options.body.get('secret'), 'private-key');
      assert.equal(options.body.get('response'), 'test-token');
      return Response.json({ success: true, hostname: 'example.test', action: 'feedback' });
    },
    FEEDBACK_NOTIFY_TO: 'owner@example.test',
    MAIL_PROVIDER: 'resend', RESEND_FROM: 'site@example.test', RESEND_API_KEY: 'mock',
    MAIL_REQUEST: async (_, options) => {
      assert.equal(options.redirect, 'manual');
      mails.push(JSON.parse(options.body));
      return Response.json({ id: 'mock' });
    },
  };
  async function post(overrides = {}, from = origin) {
    const jobs = [];
    const response = await onRequestPost({
      env, waitUntil: job => jobs.push(job),
      request: new Request(origin + '/api/feedback', {
        method: 'POST',
        headers: { Origin: from, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1' },
        body: JSON.stringify({
          id: crypto.randomUUID(), message: '  需要改进  ', category: 'issue', locale: 'zh-CN', token: 'test-token',
          ...overrides,
        }),
      }),
    });
    await Promise.all(jobs);
    return response;
  }
  const rows = () => db.prepare('SELECT * FROM feedback').all();
  return { db, env, mails, post, rows };
}

test('configuration exposes only the public site key, fails closed without verification', async t => {
  const { env, post, rows } = setup(t);
  assert.deepEqual(await onRequestGet({ env }).json(), { siteKey: 'public-key' });
  delete env.TURNSTILE_SECRET_KEY;
  assert.equal(onRequestGet({ env }).status, 503);
  assert.equal((await post()).status, 503);
  assert.equal(rows().length, 0);
});

test('anonymous submission is stored before notification and has no account or IP', async t => {
  const { post, rows, mails } = setup(t);
  const response = await post();
  assert.equal(response.status, 201);
  const [row] = rows();
  assert.deepEqual(await response.json(), { ok: true, id: row.id });
  assert.equal(row.message, '需要改进');
  assert.equal(row.email, null);
  assert.equal(row.status, 'open');
  assert.equal(row.notification, 'sent');
  assert.doesNotMatch(JSON.stringify(row), /192\.0\.2\.1|test-token/);
  assert.equal(mails.length, 1);
});

test('parallel retries produce one row and one private notification, including on conflict', async t => {
  const { post, rows, mails } = setup(t);
  const data = { id: crypto.randomUUID(), email: 'person@example.test', category: 'suggestion', locale: 'ja' };
  const responses = await Promise.all([post(data), post(data)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 201]);
  assert.equal((await post({ ...data, message: 'changed' })).status, 400);
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].email, data.email);
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].to, ['owner@example.test']);
  assert.ok(mails[0].text.includes(data.id));
  assert.doesNotMatch(JSON.stringify(mails), /person@example|需要改进/);
});

test('invalid or extra fields, attachments, oversized body and foreign origins are rejected', async t => {
  const { post, rows } = setup(t);
  for (const invalid of [{ message: ' ' }, { message: 'x'.repeat(2001) }, { message: 'a\0b' },
    { email: 'invalid' }, { locale: 'xx' }, { id: 'wrong' }, { token: '' }, { category: 'invalid' }, { file: 'data' }]) {
    assert.equal((await post(invalid)).status, 400);
  }
  assert.equal((await post({ message: 'x'.repeat(18000) })).status, 413);
  assert.equal((await post({}, 'https://other.test')).status, 403);
  assert.equal(rows().length, 0);
});

test('challenge result must match the hostname and action, outages do not accept data', async t => {
  const { env, post, rows } = setup(t);
  for (const bad of [{ success: false }, { hostname: 'other.test' }, { action: 'login' }]) {
    env.TURNSTILE_REQUEST = async () => Response.json({ success: true, hostname: 'example.test', action: 'feedback', ...bad });
    assert.equal((await post()).status, 403);
  }
  env.TURNSTILE_REQUEST = async () => { throw Error('offline'); };
  assert.equal((await post()).status, 503);
  assert.equal(rows().length, 0);
});

test('five verified requests per IP per 15-minute window', async t => {
  const { post, rows } = setup(t);
  for (let i = 0; i < 5; i++) assert.equal((await post()).status, 201);
  const last = await post();
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('Retry-After')) > 0);
  assert.equal(rows().length, 5);
});

test('mail outage or missing recipient never discards a saved message', async t => {
  const { env, post, rows } = setup(t);
  env.MAIL_REQUEST = async () => { throw Error('offline'); };
  assert.equal((await post()).status, 201);
  delete env.FEEDBACK_NOTIFY_TO;
  assert.equal((await post()).status, 201);
  assert.deepEqual(rows().map(row => row.notification).sort(), ['failed', 'unconfigured']);
});

test('no notification or false receipt without the feedback migration', async t => {
  const { db, post, mails } = setup(t);
  db.exec('DROP TABLE feedback');
  assert.equal((await post()).status, 503);
  assert.equal(mails.length, 0);
});

test('Turnstile and notification redirects fail without a second request', async t => {
  const { env, post, rows } = setup(t);
  const calls = [];
  const redirect = async (url, options) => {
    calls.push([url, options.redirect]);
    return Response.redirect('https://other.invalid/', 302);
  };
  const verify = env.TURNSTILE_REQUEST;
  env.TURNSTILE_REQUEST = env.MAIL_REQUEST = redirect;
  assert.equal((await post()).status, 503);
  assert.equal(rows().length, 0);
  env.TURNSTILE_REQUEST = verify;
  assert.equal((await post()).status, 201);
  assert.equal(rows()[0].notification, 'failed');
  assert.deepEqual(calls, [
    ['https://challenges.cloudflare.com/turnstile/v0/siteverify', 'manual'],
    ['https://api.resend.com/emails', 'manual'],
  ]);
});
