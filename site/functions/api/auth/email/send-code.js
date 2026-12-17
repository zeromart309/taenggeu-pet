import {
  authenticateRequest,
  handleError,
  json,
  optionsResponse,
  randomBytes,
  randomId,
  readJson,
  requireDb,
  sanitizeEmail,
  sendEmailCode,
  sha256Hex,
} from '../../_lib/cloud.js';

const RATE_LIMIT_MS = 60 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;

function generateSixDigitCode() {
  const bytes = randomBytes(4);
  const value =
    ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  return String(value % 1_000_000).padStart(6, '0');
}

export async function onRequestOptions({ request }) {
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  try {
    const db = requireDb(env);
    const body = await readJson(request, 8 * 1024);
    const email = sanitizeEmail(body.email);
    const purpose = body.purpose === 'bind' ? 'bind' : 'recover';

    let userId = null;
    if (purpose === 'bind') {
      const auth = await authenticateRequest(request, env);
      userId = auth.userId;
      const existing = await db
        .prepare('SELECT id FROM users WHERE email = ?1')
        .bind(email)
        .first();
      if (existing && existing.id !== userId) {
        return json({ error: 'Email is already linked to another passport' }, 409, request);
      }
    } else {
      const existing = await db
        .prepare('SELECT id FROM users WHERE email = ?1')
        .bind(email)
        .first();
      if (!existing) {
        return json({ error: 'No passport found for this email' }, 404, request);
      }
      userId = existing.id;
    }

    const now = Date.now();
    const recent = await db
      .prepare(
        'SELECT created_at FROM email_codes WHERE email = ?1 ORDER BY created_at DESC LIMIT 1',
      )
      .bind(email)
      .first();
    if (recent && now - Number(recent.created_at) < RATE_LIMIT_MS) {
      return json({ error: 'Please wait 60 seconds before requesting another code' }, 429, request);
    }

    const code = generateSixDigitCode();
    const codeHash = await sha256Hex(`${email}:${purpose}:${code}`);
    const id = randomId('otp_');

    await db
      .prepare(
        `INSERT INTO email_codes (id, email, user_id, purpose, code_hash, attempts, expires_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)`,
      )
      .bind(id, email, userId, purpose, codeHash, now + CODE_TTL_MS, now)
      .run();

    const delivery = await sendEmailCode(env, email, code, purpose);
    return json(
      {
        ok: true,
        expiresInSeconds: Math.floor(CODE_TTL_MS / 1000),
        ...(delivery.devCode ? { devCode: delivery.devCode } : {}),
      },
      200,
      request,
    );
  } catch (error) {
    return handleError(error, request);
  }
}
