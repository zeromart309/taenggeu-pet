import { brevoSender, sendTransactional } from '../../site/functions/api/_lib/mail.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function selectProvider(args) {
  const flags = args.filter((arg) => arg === '--brevo' || arg === '--resend');
  if (flags.length !== 1) throw Error('请选择一个邮件服务 --brevo 或 --resend');
  return flags[0].slice(2);
}
export function configFile(provider) {
  if (!['brevo', 'resend'].includes(provider)) throw Error('Unknown provider');
  return join(
    homedir(),
    '.config',
    'taenggeu-pet',
    provider === 'brevo' ? 'passport-brevo.json' : 'passport-mail.json',
  );
}
export const testSender = 'onboarding@resend.dev';
export function valid({ key, from, provider }) {
  if (provider === 'brevo')
    return (
      from === brevoSender && typeof key === 'string' && /^[!-~]{16,}$/.test(key) && !key.startsWith('re_')
    );
  if (provider !== 'resend') return false;
  return (
    typeof key === 'string' &&
    /^re_[\w-]{12,}$/.test(key) &&
    typeof from === 'string' &&
    /^[a-z\d.+_-]+@[a-z\d.-]+\.[a-z]{2,}$/i.test(from) &&
    (from === testSender || !/[@.]resend\.dev$/i.test(from))
  );
}
export function configuration(provider) {
  const configPath = configFile(provider);
  try {
    const stat = fs.lstatSync(configPath);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.mode & 0o077) return null;
    const value = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    // Legacy Resend files predate provider selection.
    if (value.provider === undefined && provider === 'resend') value.provider = provider;
    return value.provider === provider && valid(value) ? value : null;
  } catch {
    return null;
  }
}
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function compose({ kind, card, otp, email, at }, provider) {
  if (otp) {
    const purpose = { join: '注册领证', recover: '恢复并重签口令', old: '验证原邮箱', new: '绑定新邮箱' }[
      kind
    ];
    return {
      subject: '泰蛋通行证 · ' + purpose,
      text: purpose + '验证码为 ' + otp + '，10 分钟内有效，只可使用一次。请勿转发。如非本人操作，请忽略。',
    };
  }
  if (card) {
    const inline = provider === 'resend';
    const dir = new URL('../../src/sync/portraits/', import.meta.url);
    const file =
      inline && fs.readdirSync(dir).includes(card.avatar + '.webp')
        ? card.avatar + '.webp'
        : 'classic-fresh-taenggeu.webp';
    const name = escape(card.name);
    return {
      subject: '泰蛋通行证 · 领证纪念卡',
      html:
        '<div style="background:#fff5de;padding:28px;color:#54301d">' +
        (inline ? '<img width="96" alt="泰蛋" src="cid:portrait">' : '<strong>泰蛋通行证</strong>') +
        '<h2>' +
        name +
        '，欢迎领证！</h2><p>公开编号 #' +
        card.id +
        ' · 领证日 ' +
        card.issued +
        '</p><p>需要恢复通行证时，在领证的电脑上启动开发应用，进入「我的 → 邮箱恢复并重签」。</p><a href="http://127.0.0.1:15125/settings.html#lab-recover">在本机打开恢复入口</a></div>',
      attachments: inline
        ? [
            {
              filename: file,
              content: fs.readFileSync(new URL(file, dir)).toString('base64'),
              content_id: 'portrait',
              content_type: 'image/webp',
            },
          ]
        : undefined,
    };
  }
  return {
    subject: '泰蛋通行证 · 邮箱变更提醒',
    text:
      kind === 'waiting'
        ? '账户申请换绑至 ' +
          email +
          '，预计 ' +
          new Date(at).toISOString() +
          ' 生效。如非本人操作，请在「我的」取消换绑或通过原邮箱恢复。'
        : '您的通行证已更换绑定邮箱。',
  };
}
export function mailTransport(config, sendRequest = fetch) {
  // The verifier key lives for one server process. Restarting invalidates outstanding codes.
  const pepper = randomBytes(32);
  const mac = (nonce, code) =>
    createHmac('sha256', pepper)
      .update(nonce + code)
      .digest();
  return {
    status() {
      const auth = config();
      return { configured: !!auth, testMode: auth?.from === testSender };
    },
    seal(code, session) {
      const nonce = randomBytes(16).toString('hex');
      return { nonce, proof: mac(nonce, code).toString('hex'), session, attempts: 0 };
    },
    matches(c, value) {
      return (
        typeof value === 'string' &&
        /^\d{6}$/.test(value) &&
        timingSafeEqual(mac(c.nonce, value), Buffer.from(c.proof, 'hex'))
      );
    },
    async send(message) {
      const auth = config();
      if (!auth) throw Error('unconfigured');
      try {
        await sendTransactional(auth, message.to, compose(message, auth.provider), sendRequest);
      } catch {
        throw Error('sendFailed');
      }
    },
  };
}
