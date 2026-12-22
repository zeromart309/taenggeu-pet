const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PASSPORT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SHARE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export const ACCESS_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
export const REFRESH_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

const origins = new WeakMap();
export function configureCors(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = ['https://taenggeu-pet.pages.dev', 'tauri://localhost',
    'http://tauri.localhost', 'https://tauri.localhost',
    ...(env?.SYNC_ALLOWED_ORIGINS || '').split(',').map(s => s.trim())];
  if (origin && origin !== 'null' && allowed.includes(origin)) origins.set(request, origin);
}

export function corsHeaders(request) {
  const origin = origins.get(request);
  return {
    Vary: 'Origin',
    ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    "Access-Control-Expose-Headers": "Retry-After",
    'Access-Control-Max-Age': '86400',
    'X-Content-Type-Options': 'nosniff',
  };
}

export function json(data, status = 200, request = null, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request),
      ...extraHeaders,
    },
  });
}

export function optionsResponse(request) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function readJson(request, maxBytes = 256 * 1024) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw Object.assign(new Error('Expected JSON'), { status: 415 });
  const contentLength = Number(request.headers.get('Content-Length') || '0');
  if (contentLength > maxBytes) {
    throw Object.assign(new Error('Payload too large'), { status: 413 });
  }
  const reader = request.body?.getReader();
  let size = 0;
  let text = '';
  const utf8 = new TextDecoder();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw Object.assign(new Error('Payload too large'), { status: 413 });
    }
    text += utf8.decode(value, { stream: true });
  }
  try {
    const data = JSON.parse(text + utf8.decode());
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error();
    return data;
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { status: 400 });
  }
}

export function requireDb(env) {
  if (!env?.DB) {
    throw Object.assign(new Error('Cloud sync database is not configured'), { status: 503 });
  }
  return env.DB;
}

function getSecret(env) {
  const secret = env?.SYNC_JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw Object.assign(new Error('SYNC_JWT_SECRET is not configured'), { status: 503 });
  }
  return secret;
}

export function randomBytes(length) {
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return buf;
}

export function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function base64UrlEncode(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomId(prefix = '') {
  return prefix + bytesToHex(randomBytes(12));
}

function randomFromAlphabet(alphabet, length) {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function generatePassportCode() {
  return 'TAENG-' + randomFromAlphabet(PASSPORT_ALPHABET, 12).match(/.{4}/g).join('-');
}

export function normalizePassportCode(raw) {
  const code = String(raw || '').toUpperCase().replace(/[-\s]/g, '');
  const digits = code.length === 17 && code.startsWith('TAENG') ? code.slice(5) : code;
  if (!/^[A-HJ-NP-Z2-9]{12}$/.test(digits)) return null;
  return 'TAENG-' + digits.match(/.{4}/g).join('-');
}

export function generateShareCode() {
  return randomFromAlphabet(SHARE_ALPHABET, 20);
}

// Atomic fixed window, including successful requests to bound concurrent attempts.
export async function limit(request, env, action, maximum, subject) {
  const now = Date.now();
  const end = (Math.floor(now / 900000) + 1) * 900000;
  const identity = subject ?? request.headers.get('CF-Connecting-IP') ?? 'local';
  const bucket = await passportLookupHex(`limit:${action}:${end}:${identity}`, env);
  const result = await env.DB.prepare(`INSERT INTO request_limits VALUES (?1, ?2, 1)
    ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1 WHERE hits < ?3`)
    .bind(bucket, end, maximum).run();
  if (!result.meta.changes) throw Object.assign(new Error('Try again later'), {
    status: 429, retry: Math.ceil((end - now) / 1000),
  });
  if (randomBytes(1)[0] === 0) {
    await env.DB.prepare('DELETE FROM request_limits WHERE expires_at <= ?1').bind(now).run();
  }
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value)));
  return bytesToHex(new Uint8Array(digest));
}

export async function passportLookupHex(code, env) {
  const secret = env?.SYNC_LOOKUP_SECRET;
  if (!secret || secret.length < 32) throw Object.assign(new Error('Unavailable'), { status: 503 });
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(`passport:${code}`));
  return bytesToHex(new Uint8Array(sig));
}

export async function hashPassportCode(code, saltHex) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(code),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: encoder.encode(saltHex),
      iterations: 60000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signAccessToken(payload, env) {
  const secret = getSecret(env);
  const now = Date.now();
  const header = base64UrlEncode(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = base64UrlEncode(
    encoder.encode(
      JSON.stringify({
        ...payload,
        iat: Math.floor(now / 1000),
        exp: Math.floor((now + ACCESS_TTL_MS) / 1000),
      }),
    ),
  );
  const signingInput = `${header}.${body}`;
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput)));
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export async function verifyAccessToken(token, env) {
  const secret = getSecret(env);
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    base64UrlDecode(sig),
    encoder.encode(`${header}.${body}`),
  );
  if (!valid) return null;
  const parsed = JSON.parse(decoder.decode(base64UrlDecode(body)));
  if (!parsed?.sub || !parsed?.did || typeof parsed.exp !== 'number') return null;
  if (parsed.exp * 1000 < Date.now()) return null;
  return parsed;
}

export async function authenticateRequest(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (!match) {
    throw Object.assign(new Error('Unauthorized'), { status: 401 });
  }
  const claims = await verifyAccessToken(match[1], env).catch(() => null);
  if (!claims?.sid || !await env.DB.prepare(
    'SELECT 1 FROM devices WHERE user_id = ?1 AND id = ?2 AND refresh_token_hash = ?3'
  ).bind(claims.sub, claims.did, claims.sid).first()) {
    throw Object.assign(new Error('Invalid or expired access token'), { status: 401 });
  }
  return { userId: claims.sub, deviceId: claims.did, sid: claims.sid };
}

export function generateRefreshToken() {
  return `rt_${base64UrlEncode(randomBytes(32))}`;
}

export function sanitizeNickname(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[\u0000-\u001f\u007f]/g, '');
  if (!cleaned) return 'Taenggeu';
  return [...cleaned].slice(0, 24).join('');
}

export function sanitizeDeviceId(raw) {
  const cleaned = String(raw || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(cleaned)) {
    throw Object.assign(new Error('Invalid deviceId'), { status: 400 });
  }
  return cleaned;
}

export function sanitizeEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw Object.assign(new Error('Invalid email address'), { status: 400 });
  }
  return email;
}

export function maskEmail(email) {
  if (!email) return null;
  return '已绑定';
}

export async function sendEmailCode(env, email, code, purpose) {
  const apiKey = env?.RESEND_API_KEY;
  const from = env?.RESEND_FROM || 'TaenggeuPet <noreply@taenggeu.pet>';
  if (!apiKey) {
    if (env?.ALLOW_DEV_EMAIL_ECHO === 'true') {
      return { delivered: false, devCode: code };
    }
    throw Object.assign(new Error('Email service is not configured'), { status: 503 });
  }
  const subject =
    purpose === 'bind'
      ? `TaenggeuPet 邮箱绑定验证码：${code}`
      : `TaenggeuPet 通行证登录验证码：${code}`;
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 460px; margin: 0 auto; padding: 24px; background: #fff9ec; border-radius: 16px; color: #5b3a2e;">
      <h2 style="margin: 0 0 12px;">TaenggeuPet 泰蛋通行证</h2>
      <p style="margin: 0 0 16px;">你的 6 位数字验证码如下（10 分钟内有效）：</p>
      <div style="font-size: 32px; font-weight: 700; letter-spacing: 6px; padding: 14px 20px; background: #ffffff; border: 1px solid #f0dfc4; border-radius: 12px; text-align: center;">${code}</div>
      <p style="margin: 16px 0 0; font-size: 13px; color: #8c6d5f;">如果这不是你的操作，请忽略此邮件。</p>
    </div>
  `;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from, to: [email], subject, html }),
  });
  if (!response.ok) {
    throw Object.assign(new Error('Failed to send verification email'), { status: 502 });
  }
  return { delivered: true };
}

export function handleError(error, request) {
  const status = typeof error?.status === 'number' ? error.status : 500;
  const message = status >= 500 ? 'Internal server error' : error.message;
  return json({ error: message }, status, request,
    error?.retry ? { 'Retry-After': String(error.retry) } : {});
}

// UTC device budget survives revocation and sign-in. Manual requests still
// pass through the ordinary abuse limiter.
export async function automaticBudget(env, deviceId) {
  const end = (Math.floor(Date.now() / 86400000) + 1) * 86400000;
  const bucket = await passportLookupHex('auto:' + end + ':' + deviceId, env);
  const result = await env.DB.prepare(`INSERT INTO request_limits VALUES (?1, ?2, 1)
    ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1 WHERE hits < 4`).bind(bucket,end).run();
  if (!result.meta.changes) throw Object.assign(new Error('Daily limit'), {
    status:429, retry:Math.ceil((end-Date.now())/1000),
  });
}
