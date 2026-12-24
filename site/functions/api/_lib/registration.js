import { brevoSender, sendTransactional } from './mail.js';
import { passportLookupHex, sanitizeEmail } from './cloud.js';

function mailConfig(env) {
  const provider = env.MAIL_PROVIDER;
  if (env.ALLOW_DEV_EMAIL_ECHO !== 'true') {
    if (provider === 'brevo' && env.BREVO_API_KEY?.trim())
      return { provider, key: env.BREVO_API_KEY, from: brevoSender };
    if (
      provider === 'resend' &&
      env.RESEND_API_KEY?.trim() &&
      /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/i.test(env.RESEND_FROM || '') &&
      !/[@.]resend\.dev$/i.test(env.RESEND_FROM)
    )
      return { provider, key: env.RESEND_API_KEY, from: env.RESEND_FROM };
  }
  throw Object.assign(new Error('Mail unavailable'), { status: 503 });
}

export function registrationEmail(body, env) {
  const address = sanitizeEmail(body.email);
  if (!/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(address))
    throw Object.assign(new Error('Invalid email'), { status: 400 });
  mailConfig(env);
  return address;
}

export async function deliver(env, address, subject, html) {
  const auth = mailConfig(env);
  try {
    await sendTransactional(auth, address, { subject, html });
  } catch {
    throw Object.assign(new Error('Mail unavailable'), { status: 502 });
  }
}

export function sendCard(env, address, nickname, userId, now) {
  const name = nickname.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return deliver(
    env,
    address,
    '泰蛋通行证 · 领证纪念卡',
    `<div style="padding:24px;background:#fff5de;color:#54301d;border-radius:16px">
      <strong>TaenggeuPet · 泰蛋通行证</strong><h2>${name}，欢迎领证！</h2>
      <p>领证日 · ${new Date(now).toISOString().slice(0, 10)} UTC</p>
      <p>纪念编号 · ${userId.slice(-8)}</p>
      <p>请在应用中妥善保存私密口令，切勿分享。纪念卡不能用于登录。</p></div>`,
  );
}

export async function registrationProof(body, env) {
  const address = registrationEmail(body, env);
  if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code))
    throw Object.assign(new Error('Verification required'), { status: 422 });
  const email = await passportLookupHex('email:' + address, env);
  const hash = await passportLookupHex('join:' + email + ':' + body.code, env);
  return { address, email, hash };
}
