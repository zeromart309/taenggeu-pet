import { recoveryScope, trustedEmail } from '../../_lib/reissue.js';
import {
  configureCors,
  handleError,
  json,
  limit,
  optionsResponse,
  passportLookupHex,
  readJson,
  requireDb,
} from '../../_lib/cloud.js';
import { deliverRegistrationCode, registrationEmail } from '../../_lib/registration.js';

export function onRequestOptions({ request, env }) {
  configureCors(request, env);
  return optionsResponse(request);
}

/**
 * Step 1 of recovery: request a 6-digit code by email.
 * Never reveals whether the address is registered: any well-formed email gets
 * `{ ok: true, expiresInSeconds: 600 }`; mail is only sent for trusted addresses.
 */
export async function onRequestPost({ request, env }) {
  configureCors(request, env);
  try {
    const db = requireDb(env);
    const address = registrationEmail(await readJson(request, 2048), env);
    const email = await passportLookupHex('email:' + address, env);
    await limit(request, env, 'recover-ip', 5);
    await limit(request, env, 'recover-address', 3, email);
    const accepted = () => json({ ok: true, expiresInSeconds: 600 }, 200, request);
    const user = await db.prepare(`SELECT id,passport_lookup FROM users WHERE email=?1 AND ${trustedEmail}`).bind(email).first();
    if (!user) return accepted();
    await limit(request, env, 'recover-total', 15, 'all');
    await deliverRegistrationCode(env, db, 'recover', email, address, undefined, recoveryScope(user));
    return accepted();
  } catch (error) {
    return handleError(error, request);
  }
}
