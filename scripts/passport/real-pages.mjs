// Node-only adapter. Production rejects Resend test domains, so substitute the
// locally configured test sender only at the final, fixed Resend endpoint.
import { testSender, valid } from './mail.mjs';
import { CARD_SUBJECT } from '../../site/functions/api/_lib/card.js';

export function realMailBindings(auth, request = fetch) {
  if (!auth || !valid(auth)) throw Error('Invalid local mail configuration');
  const brevo = auth.provider === 'brevo';
  const url = brevo ? 'https://api.brevo.com/v3/smtp/email' : 'https://api.resend.com/emails';
  return {
    MAIL_PROVIDER: auth.provider,
    ...(brevo
      ? { BREVO_API_KEY: auth.key }
      : {
          RESEND_API_KEY: auth.key,
          RESEND_FROM: auth.from === testSender ? 'passport@local.example.invalid' : auth.from,
        }),
    async MAIL_REQUEST(endpoint, options) {
      if (endpoint !== url) throw Error('Unexpected mail endpoint');
      const body = JSON.parse(options.body);
      if (body.subject === CARD_SUBJECT) {
        const files = brevo ? body.attachment : body.attachments;
        if (files?.length !== 1 || !files[0].content?.startsWith('iVBORw0KGgo'))
          throw Error('Missing PNG attachment');
      }
      if (auth.from === testSender) body.from = 'TaenggeuPet <' + testSender + '>';
      return request(url, { ...options, body: JSON.stringify(body), redirect: 'error' });
    },
  };
}
