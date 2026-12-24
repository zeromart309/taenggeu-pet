import test from 'node:test';
import assert from 'node:assert/strict';
import { realMailBindings } from './real-pages.mjs';
import { testSender } from './mail.mjs';
import { localAssets } from './assets.mjs';
import { sendCard } from '../../site/functions/api/_lib/registration.js';
import { brevoSender } from '../../site/functions/api/_lib/mail.js';

for (const auth of [
  { provider: 'resend', from: testSender, key: 're_mock_only_not_live' },
  { provider: 'resend', from: 'sender@example.invalid', key: 're_mock_only_not_live' },
  { provider: 'brevo', from: brevoSender, key: 'mock-only-not-live' },
]) {
  test('local real adapter sends only the standalone PNG via stub: ' + auth.from, async () => {
    const calls = [];
    const env = {
      ASSETS: localAssets,
      ...realMailBindings(auth, async (url, options) => {
        calls.push({ url, body: JSON.parse(options.body) });
        return Response.json({ id: 'stub', messageId: 'stub' });
      }),
    };
    const send = () =>
      sendCard(env, 'recipient@example.invalid', '安安', 'usr_example', Date.now(), 'classic-fresh-taenggeu');
    assert.equal(await send(), true);
    const [{ url, body }] = calls;
    const brevo = auth.provider === 'brevo';
    assert.equal(url, brevo ? 'https://api.brevo.com/v3/smtp/email' : 'https://api.resend.com/emails');
    if (!brevo) assert.equal(body.from, 'TaenggeuPet <' + auth.from + '>');
    const [file] = body.attachment ?? body.attachments;
    assert.equal(file.filename ?? file.name, 'taenggeu-passport-card.png');
    const png = Buffer.from(file.content, 'base64');
    assert.equal(png.readUInt32BE(16), 1272);
    assert.equal(png.readUInt32BE(20), 800);
    assert.ok(!JSON.stringify(body).includes('cid:'));
    env.ASSETS = null;
    await assert.rejects(send, /Mail unavailable/);
    assert.equal(calls.length, 1);
  });
}
