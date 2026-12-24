import { configFile, selectProvider, testSender, valid } from './mail.mjs';
import { brevoSender } from '../../site/functions/api/_lib/mail.js';
import fs from 'node:fs';
import { dirname } from 'node:path';
import { Writable } from 'node:stream';
import { createInterface } from 'node:readline/promises';
const { stdin, stdout } = process;
if (!stdin.isTTY || !stdout.isTTY) throw Error('请在本机交互终端运行');
const provider = selectProvider(process.argv.slice(2));
const configPath = configFile(provider);
const silent = new Writable({
  write(_chunk, _encoding, done) {
    done();
  },
});
const prompt = createInterface({ input: stdin, output: silent, terminal: true, historySize: 0 });
prompt.on('SIGINT', () => {
  prompt.close();
  process.exit(1);
});
let from, key;
try {
  if (provider === 'brevo') {
    from = brevoSender;
    stdout.write('泰蛋通行证 <' + from + '>\nBrevo API Key（隐藏输入）：');
  } else {
    stdout.write(`没有自有域名可使用 ${testSender}，只能发给 Resend 注册邮箱。\n`);
    stdout.write('测试发件地址或已验证域名下的发件地址（隐藏输入）：');
    from = (await prompt.question('')).trim();
    stdout.write('\nResend API Key（隐藏输入）：');
  }
  key = (await prompt.question('')).trim();
} finally {
  prompt.close();
  stdout.write('\n');
}
if (!valid({ provider, key, from })) throw Error('请检查发件地址和 API Key 格式');
fs.mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
const temp = configPath + '.' + process.pid;
fs.writeFileSync(temp, JSON.stringify({ provider, key, from }), { flag: 'wx', mode: 0o600 });
fs.renameSync(temp, configPath);
if (from === testSender) console.log('测试模式仅可发给 Resend 注册邮箱。');
console.log('配置已保存，未发送邮件。应用可直接读取。');
