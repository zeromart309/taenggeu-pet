// Exercise production welcome code with a private browser origin and a page-local clock.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { build } from 'vite';

async function exercise() {
  const { claimDecemberGift: claim, mountWelcome } = window.giftTest;
  const check = (ok, reason) => { if (!ok) throw Error(reason); };
  const local = (year, month, day, ...time) => new Date(year, month - 1, day, ...time);
  check(!await claim(local(2030, 11, 30, 23, 59, 59, 999)), 'before December');
  const first = local(2030, 12, 1);
  check(!await claim(first, () => false), 'stale hatch');
  const parallel = await Promise.all([claim(first), claim(first)]);
  check(parallel.filter(Boolean).length === 1, 'one annual winner');
  check(!await claim(local(2030, 12, 31)), 'same year');
  check(!await claim(local(2031, 1, 1)), 'January');
  check(await claim(local(2031, 12, 31, 23, 59, 59, 999)), 'last December millisecond');

  const RealDate = Date;
  window.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [2032, 11, 1])); }
  };
  const canvas = document.createElement('canvas');
  const scene = { getDomElement: () => canvas };
  const settings = { onboardingCompleted: true };
  const noop = () => {};
  let hidden = true;
  const tour = mountWelcome(document.body, scene, () => settings, key => key, noop, noop, {}, noop, () => hidden);
  check(!scene.hatch, 'completed upgrade must not hatch');
  tour.settingsVisibility(true);
  settings.onboardingCompleted = false;
  tour.sync();
  // No claim while settings cover the lesson or the pet is hidden.
  tour.settingsVisibility(false);
  await claim(local(2033, 12, 1));
  check(!scene.hatch.gift, 'hidden replay');
  hidden = false;
  tour.tryGift();
  // Queue a second read after the welcome transaction, without relying on wall time.
  check(!await claim() && scene.hatch.gift, 'first eligible replay');
  tour.replay();
  check(!await claim() && !scene.hatch.gift, 'ordinary repeat hatch');
  return 'passed';
}

const [bundle] = await build({
  configFile: false, logLevel: 'error',
  define: { 'import.meta.env.VITE_PREVIEW_DECEMBER_GIFT': '"1"' },
  plugins: [{
    name: 'gift-test',
    resolveId: id => id.endsWith('/gift-test') ? 'gift-test' : null,
    load: id => id === 'gift-test'
      ? "export { mountWelcome } from '/src/app/welcome.ts'; export { claimDecemberGift } from '/src/app/decemberGift.ts';"
      : null,
  }],
  build: { write: false, lib: { entry: 'gift-test', name: 'giftTest', formats: ['iife'] } },
});
const js = bundle.output.find(item => item.type === 'chunk').code;
const server = createServer((req, res) => {
  if (req.url === '/test.js') res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(js);
  else res.end('<!doctype html><body><script src="/test.js"></script></body>');
});
const browser = async (...args) => (await promisify(execFile)('agent-browser',
  ['--session', 'gift-' + process.pid, ...args])).stdout.trim();
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await browser('open', 'http://127.0.0.1:' + server.address().port);
  assert.equal(JSON.parse(await browser('eval', '(' + exercise.toString() + ')()')), 'passed');
  console.log('December gift production checks passed');
} finally {
  server.close();
  await browser('close');
}
