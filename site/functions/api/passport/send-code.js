import {
  configureCors,
  handleError,
  json,
  limit,
  optionsResponse,
  passportLookupHex,
  randomId,
  readJson,
  requireDb,
} from '../_lib/cloud.js';
import { deliver, registrationEmail } from '../_lib/registration.js';

export function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

export async function onRequestPost({ request, env }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    const address = registrationEmail(await readJson(request, 2048), env);
    const email = await passportLookupHex('email:' + address, env);
    await limit(request, env, 'join-ip', 5);
    await limit(request, env, 'join-address', 3, email);
    const accepted = () => json({ ok: true, expiresInSeconds: 600 }, 200, request);
    if (await db.prepare('SELECT id FROM users WHERE email=?1').bind(email).first()) return accepted();

    const now = Date.now();
    const id = randomId('join_');
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
    const hash = await passportLookupHex('join:' + email + ':' + code, env);
    // Reserve the cooldown atomically. Pending deliveries cannot be redeemed.
    const result = await db
      .prepare(
        `INSERT INTO email_codes
      (id,email,purpose,code_hash,expires_at,created_at)
      SELECT ?1,?2,'join',?3,0,?4 WHERE NOT EXISTS
      (SELECT 1 FROM email_codes WHERE email=?2 AND purpose='join' AND created_at>?5)`,
      )
      .bind(id, email, hash, now, now - 60000)
      .run();
    if (!result.meta.changes) return accepted();
    try {
      await limit(request, env, 'join-total', 15, 'all');
      await deliver(
        env,
        address,
        '泰蛋通行证 · 注册验证码',
        `<h2>TaenggeuPet</h2><p>注册验证码 <strong>${code}</strong>，10 分钟内有效，仅可使用一次。请勿转发。如非本人申请，请忽略。</p>`,
      );
    } catch (error) {
      await db.prepare('DELETE FROM email_codes WHERE id=?1').bind(id).run();
      throw error;
    }
    await db.batch([
      db.prepare("DELETE FROM email_codes WHERE purpose='join' AND created_at<?1").bind(now - 600000),
      db
        .prepare("DELETE FROM email_codes WHERE email=?1 AND purpose='join' AND created_at<?2")
        .bind(email, now),
      db.prepare('UPDATE email_codes SET expires_at=?1 WHERE id=?2').bind(now + 600000, id),
    ]);
    return accepted();
  } catch (error) {
    return handleError(error, request);
  }
}
