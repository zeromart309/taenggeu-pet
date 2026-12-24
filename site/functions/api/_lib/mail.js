// Shared by Pages and PassportDEV. A request always targets exactly one provider.
export const brevoSender = 'passport@mail.zeromart.cc.cd';

export async function sendTransactional({ provider, key, from }, to, message, request = fetch) {
  const { subject, text, html } = message;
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
  } else if (provider === 'resend') {
    url = 'https://api.resend.com/emails';
    headers.Authorization = 'Bearer ' + key;
    receipt = 'id';
    body = { from: 'TaenggeuPet <' + from + '>', to: [to], ...message };
  } else {
    throw Error('Mail unavailable');
  }
  const response = await request(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers,
    body: JSON.stringify(body),
  });
  const id = response.ok && (await response.json())[receipt];
  if (typeof id !== 'string' || !id.trim()) throw Error('Mail unavailable');
}
