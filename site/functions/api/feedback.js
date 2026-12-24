import { json, limit, readJson } from './_lib/cloud.js';
import { mailConfig, sendTransactional } from './_lib/mail.js';

const categories = new Map([['issue', '使用问题'], ['suggestion', '功能建议'], ['other', '其他']]);
const fields = new Set(['id', 'category', 'message', 'email', 'locale', 'token']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validEmail = value => typeof value === 'string' && value.length <= 254 &&
  /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value);

function ready(env) {
  return env.DB && env.SYNC_LOOKUP_SECRET?.length >= 32 &&
    env.TURNSTILE_SITE_KEY?.trim() && env.TURNSTILE_SECRET_KEY?.trim();
}

const unavailable = () => json({ error: 'unavailable' }, 503);

// The public endpoint never reads back submissions or exposes the notification address.
export function onRequestGet({ env }) {
  return ready(env) ? json({ siteKey: env.TURNSTILE_SITE_KEY }) : unavailable();
}

async function verify(env, token, hostname) {
  const request = typeof env.TURNSTILE_REQUEST === 'function' ? env.TURNSTILE_REQUEST : fetch;
  const response = await request('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token }),
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Verification unavailable');
  const result = await response.json();
  return result.success === true && result.action === 'feedback' && result.hostname === hostname;
}

async function notify(env, id, category) {
  let state = 'unconfigured';
  if (validEmail(env.FEEDBACK_NOTIFY_TO)) {
    try {
      await sendTransactional(mailConfig(env), env.FEEDBACK_NOTIFY_TO, {
        subject: '泰蛋反馈 · ' + categories.get(category),
        text: '收到一条新反馈。请在 Cloudflare D1 的 feedback 表中查看。\n反馈编号 ' + id,
      }, typeof env.MAIL_REQUEST === 'function' ? env.MAIL_REQUEST : fetch);
      state = 'sent';
    } catch {
      state = 'failed';
    }
  }
  await env.DB.prepare('UPDATE feedback SET notification = ? WHERE id = ?').bind(state, id).run();
}

export async function onRequestPost({ request, env, waitUntil }) {
  const url = new URL(request.url);
  if (request.headers.get('Origin') !== url.origin) return json({ error: 'origin' }, 403);
  if (!ready(env)) return unavailable();

  try {
    const body = await readJson(request, 16384);
    const { id, category, message, email = '', locale, token } = body;
    if (Object.keys(body).some(key => !fields.has(key)) ||
        typeof id !== 'string' || !uuid.test(id) || !categories.has(category) ||
        !['zh-CN', 'en', 'ko', 'ja'].includes(locale) ||
        typeof message !== 'string' || !message.trim() || message.length > 2000 || message.includes('\0') ||
        (email !== '' && !validEmail(email)) ||
        typeof token !== 'string' || !token.trim() || token.length > 2048) {
      return json({ error: 'invalid' }, 400);
    }
    if (!await verify(env, token, url.hostname)) return json({ error: 'verification' }, 403);
    await limit(request, env, 'feedback', 5);
    const result = await env.DB.prepare(
      'INSERT INTO feedback (id,category,message,email,locale,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING'
    ).bind(id, category, message.trim(), email || null, locale, Date.now()).run();

    // Retries after a lost response must not create another ticket or send a second notification.
    if (!result.meta.changes) {
      const same = await env.DB.prepare(
        'SELECT 1 FROM feedback WHERE id=? AND category=? AND message=? AND email IS ? AND locale=?'
      ).bind(id, category, message.trim(), email || null, locale).first();
      return same ? json({ ok: true, id }) : json({ error: 'invalid' }, 400);
    }
    waitUntil(notify(env, id, category));
    return json({ ok: true, id }, 201);
  } catch (error) {
    if (error.retry) return json({ error: 'limited' }, 429, null, { 'Retry-After': String(error.retry) });
    if ([400, 413, 415].includes(error.status)) return json({ error: 'invalid' }, error.status);
    return unavailable();
  }
}
