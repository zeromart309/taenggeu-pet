// Shared one-time-code issuance for the passport join and recover flows.
// Every code is a 6-digit value stored only as an HMAC hash (passportLookupHex),
// valid for 10 minutes, with a 60-second per-address cooldown.
import { passportLookupHex, randomId } from './cloud.js';
import { deliver } from './registration.js';

export const CODE_TTL_MS = 600000;
const COOLDOWN_MS = 60000;

export function generateSixDigitCode() {
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
}

export function emailCodeHash(purpose, email, code, env, scope = '') {
  return passportLookupHex(`${purpose}:${email}:${scope ? scope + ':' : ''}${code}`, env);
}

/**
 * Issue an email verification code for `purpose` ('join' | 'recover') and deliver it.
 * `email` is the already-HMAC'd email lookup (passportLookupHex('email:'+address)).
 * Returns { sent: false } without sending when the per-address 60s cooldown is active,
 * so callers can keep the same "accepted" shape and never reveal whether an address exists.
 */
export async function issueEmailCode({
  db,
  env,
  purpose,
  email,
  address,
  subject,
  html,
  afterReserve,
  scope,
}) {
  const now = Date.now();
  const id = `${purpose}_${randomId('')}`.slice(0, 40);
  const code = generateSixDigitCode();
  const hash = await emailCodeHash(purpose, email, code, env, scope);
  // Reserve the cooldown atomically. Pending deliveries cannot be redeemed.
  const result = await db
    .prepare(
      `INSERT INTO email_codes
      (id,email,purpose,code_hash,expires_at,created_at)
      SELECT ?1,?2,?3,?4,0,?5 WHERE NOT EXISTS
      (SELECT 1 FROM email_codes WHERE email=?2 AND purpose=?3 AND created_at>?6)`,
    )
    .bind(id, email, purpose, hash, now, now - COOLDOWN_MS)
    .run();
  if (!result.meta.changes) return { sent: false };
  try {
    // A caller that needs an extra global budget (e.g. join-total) counts it only
    // once the per-address cooldown reservation succeeded, like the original flow.
    if (afterReserve) await afterReserve();
    await deliver(env, address, subject, html(code));
  } catch (error) {
    await db.prepare('DELETE FROM email_codes WHERE id=?1').bind(id).run();
    throw error;
  }
  await db.batch([
    db.prepare('DELETE FROM email_codes WHERE purpose=?1 AND created_at<?2').bind(purpose, now - CODE_TTL_MS),
    db
      .prepare('DELETE FROM email_codes WHERE email=?1 AND purpose=?2 AND created_at<?3')
      .bind(email, purpose, now),
    db.prepare('UPDATE email_codes SET expires_at=?1 WHERE id=?2').bind(now + CODE_TTL_MS, id),
  ]);
  return { sent: true };
}
