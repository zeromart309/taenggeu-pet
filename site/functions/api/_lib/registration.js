import { cardName } from './cardName.js';
import { mailConfig, sendTransactional } from './mail.js';
import { publicPassportId, sanitizeEmail } from './cloud.js';
import { CARD_SUBJECT, buildCardPng } from './card.js';
import { issueEmailCode } from './otp.js';

/**
 * Validate an email address (format only; no mail channel needed).
 * Registration no longer verifies emails: no code / email_verified_at is required.
 */
export function normalizeEmail(email) {
  const address = sanitizeEmail(email);
  if (address.endsWith('@163.cin')) throw Object.assign(new Error('Invalid email'), {status: 400});
  if (!/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(address))
    throw Object.assign(new Error('Invalid email'), { status: 400 });
  return address;
}

/** Validate an email address AND require a configured mail channel (for sending codes). */
export function registrationEmail(body, env) {
  const address = normalizeEmail(body.email);
  mailConfig(env);
  return address;
}

export async function deliver(env, address, subject, html, attachments) {
  const auth = mailConfig(env);
  try {
    await sendTransactional(
      auth,
      address,
      {
        subject,
        html,
        ...(attachments?.length ? { attachments } : {}),
      },
      typeof env.MAIL_REQUEST === 'function' ? env.MAIL_REQUEST : fetch,
    );
  } catch {
    throw Object.assign(new Error('Mail unavailable'), { status: 502 });
  }
}

/**
 * Send a 6-digit code for `purpose` ('join' | 'recover') using the shared
 * 10-minute TTL / 60s cooldown mechanism in otp.js. Returns { sent } where
 * sent=false means the cooldown swallowed it (callers still answer 200 accepted).
 */
export async function deliverRegistrationCode(env, db, purpose, email, address, afterReserve, scope) {
  const subject = purpose === 'recover' ? '泰蛋通行证 · 恢复并重签口令' : '泰蛋通行证 · 注册验证码';
  const action = purpose === 'recover' ? '恢复通行证' : '注册';
  return issueEmailCode({
    db,
    env,
    purpose,
    email,
    address,
    subject,
    afterReserve,
    scope,
    html: (code) =>
      `<h2>TaenggeuPet</h2><p>${action}验证码 <strong>${code}</strong>，10 分钟内有效，仅可使用一次。请勿转发。如非本人申请，请忽略。</p>`,
  });
}

const escapeHtml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export async function sendCard(env, address, nickname, userId, now, portrait) {
  nickname = cardName(nickname);
  const issued = new Date(now).toISOString().slice(0, 10);
  const serial = publicPassportId(userId);
  const content = await buildCardPng(env, { nickname, issued, serial, portrait }).catch(() => null);
  const html = `<div style="background:#fff8e9;padding:24px;color:#402c22">
    <h2>${escapeHtml(nickname)}，欢迎领证！</h2>
    <p>领证日 · ${issued} UTC</p><p>公开编号 · #${escapeHtml(serial)}</p>
    ${content ? '<p>附件为展示卡，可分享。</p>' : '<p>展示卡图片未生成。</p>'}
    <p>展示卡不能用于登录。请妥善保存私密口令，切勿分享。</p></div>`;
  const files = content ? [{ filename: 'taenggeu-passport-card.png', content }] : [];
  await deliver(env, address, CARD_SUBJECT, html, files);
  return Boolean(content);
}
