import { brevoSender, sendTransactional } from './mail.js';
import { sanitizeEmail } from './cloud.js';
import { CARD_SUBJECT, cardAssets, loadPortraitBase64 } from './card.js';
import { issueEmailCode } from './otp.js';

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

/**
 * Validate an email address (format only; no mail channel needed).
 * Registration no longer verifies emails: no code / email_verified_at is required.
 */
export function normalizeEmail(email) {
  const address = sanitizeEmail(email);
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
    await sendTransactional(auth, address, {
      subject,
      html,
      ...(attachments?.length ? { attachments } : {}),
    });
  } catch {
    throw Object.assign(new Error('Mail unavailable'), { status: 502 });
  }
}

/**
 * Send a 6-digit code for `purpose` ('join' | 'recover') using the shared
 * 10-minute TTL / 60s cooldown mechanism in otp.js. Returns { sent } where
 * sent=false means the cooldown swallowed it (callers still answer 200 accepted).
 */
export async function deliverRegistrationCode(env, db, purpose, email, address, afterReserve) {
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
    html: (code) =>
      `<h2>TaenggeuPet</h2><p>${action}验证码 <strong>${code}</strong>，10 分钟内有效，仅可使用一次。请勿转发。如非本人申请，请忽略。</p>`,
  });
}

function utf8Base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const escapeHtml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/**
 * Send the "领证纪念卡" (commemorative card) email.
 *
 * Implementation shape (why not canvas): Cloudflare Pages Functions have no Canvas
 * or image pipeline, so the card is drawn from a plain-string SVG template (card.js)
 * and, when the runtime can encode it, rasterised by the bundled pure-JS PNG encoder.
 * The PNG is attached as an inline cid image and is the primary visible card; the SVG
 * source is attached as a second inline part (`cid:passportCardSvg`) for clients that
 * prefer vector; the original WebP portrait travels inline as `cid:portrait` and is
 * referenced by the SVG. HTML fallback carries nickname / date / serial for clients
 * that block remote/cid images. No passport code or password is ever included.
 */
export async function sendCard(env, address, nickname, userId, now, portrait) {
  const issued = new Date(now).toISOString().slice(0, 10);
  const serial = String(userId || '').slice(-8).toUpperCase() || 'TAENGGEU';
  const avatarBase64 = await loadPortraitBase64(env, portrait);
  const { svg, pngBase64, attachments } = await cardAssets({
    nickname,
    issued,
    serial,
    avatarBase64,
    portrait,
  });
  if (pngBase64) {
    // SVG source is the vector alternative, base64-encoded as an inline image too.
    attachments.push({
      filename: 'taenggeu-passport-card.svg',
      content: utf8Base64(svg),
      contentType: 'image/svg+xml',
      contentId: 'passportCardSvg',
    });
  }
  const name = escapeHtml(nickname);
  const avatar = avatarBase64
    ? `<img src="cid:portrait" width="48" height="48" alt="头像" style="display:inline-block;vertical-align:middle;border-radius:50%;margin-right:10px"/>`
    : '';
  const html = `<div style="padding:24px;background:#fff5de;color:#54301d;border-radius:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
  <strong>TaenggeuPet · 泰蛋通行证</strong>
  <h2 style="display:inline-block;vertical-align:middle">${avatar}${name}，欢迎领证！</h2>
  ${
    pngBase64
      ? `<img src="cid:passportCard" width="760" height="440" alt="泰蛋通行证纪念卡" style="display:block;max-width:100%;height:auto;border-radius:16px;margin:12px 0"/>`
      : `<p><img src="cid:passportCardSvg" width="760" height="440" alt="泰蛋通行证纪念卡" style="display:block;max-width:100%;height:auto;border-radius:16px;margin:12px 0"/></p>`
  }
  <p>领证日 · ${escapeHtml(issued)} UTC</p>
  <p>纪念编号 · #${escapeHtml(serial)}</p>
  <p>纪念卡不能用于登录，请妥善保存私密口令，切勿分享。</p></div>`;
  await deliver(env, address, CARD_SUBJECT, html, attachments);
  return { png: Boolean(pngBase64), attachments: attachments.map((a) => a.contentId) };
}

