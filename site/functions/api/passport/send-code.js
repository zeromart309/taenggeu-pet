import {
  configureCors,
  handleError,
  json,
  limit,
  optionsResponse,
  passportLookupHex,
  readJson,
  requireDb,
} from '../_lib/cloud.js';
import { deliverRegistrationCode, registrationEmail } from '../_lib/registration.js';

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
    await deliverRegistrationCode(env, db, 'join', email, address, () =>
      limit(request, env, 'join-total', 15, 'all'),
    );
    return accepted();
  } catch (error) {
    return handleError(error, request);
  }
}
