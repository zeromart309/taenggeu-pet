// Shared by Pages and PassportDEV. A request always targets exactly one provider.
export const brevoSender = 'passport@mail.zeromart.cc.cd';

export function mailConfig(env) {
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

// Optional attachment fields accepted on `message`:
//   attachments: [{ filename, content, contentType?, contentId? }]  (content is base64)
// Brevo maps them onto the documented `attachment` array;
// Resend maps them onto its documented `attachments` array (`content_id` = contentId).
// When `html` is supplied but `text` is missing, a plain-text version is derived
// so transactional mails are never HTML-only (Brevo requires textContent or htmlContent).
function plainText(html) {
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|tr|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function sendTransactional({ provider, key, from }, to, message, request = fetch) {
  const { subject, html, attachments } = message;
  const text = message.text ?? (html ? plainText(html) : undefined);
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  let url, body, receipt;
  if (provider === 'brevo' && from === brevoSender) {
    url = 'https://api.brevo.com/v3/smtp/email';
    headers['api-key'] = key;
    receipt = 'messageId';
    body = {
      sender: { name: '泰蛋通行证', email: from },
      to: [{ email: to }],
      subject,
      textContent: text,
      htmlContent: html && '<html><body>' + html + '</body></html>',
    };
    if (attachments?.length)
      body.attachment = attachments.map(({ filename, content }) => ({ name: filename, content }));
  } else if (provider === 'resend') {
    url = 'https://api.resend.com/emails';
    headers.Authorization = 'Bearer ' + key;
    receipt = 'id';
    body = { from: 'TaenggeuPet <' + from + '>', to: [to], ...message };
    // Resend expects `content_id` (and an explicit `text`, never `html` alone).
    if (body.text === undefined && text !== undefined) body.text = text;
    if (attachments?.length)
      body.attachments = attachments.map((a) => ({
        filename: a.filename,
        content: a.content,
        ...(a.contentType ? { contentType: a.contentType } : {}),
        ...(a.contentId ? { content_id: a.contentId } : {}),
      }));
  } else {
    throw Error('Mail unavailable');
  }
  const response = await request(url, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
    headers,
    body: JSON.stringify(body),
  });
  const id = response.ok && (await response.json())[receipt];
  if (typeof id !== 'string' || !id.trim()) throw Error('Mail unavailable');
}
