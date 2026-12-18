// Run with node scripts/welcome.browser.mjs. No desktop permissions or user data needed.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'vite';
import assert from 'node:assert/strict';

async function exercise(platform) {
  let enabled = false, writes = 0, completed = 0, failOpen = false, failWrite = false;
  const requests = [];
  let attempt = 0;
  const settings = { globalInputEnabled: true, privacyPasswordGuard: true, onboardingShown: false, onboardingCompleted: false };
  window.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      if (command === 'get_permission_status') return permissions;
      if (command === 'request_input_permission') {
        requests.push(args.target);
        return { ...permissions, askedInput: true, askedAx: true };
      }
      if (command !== 'welcome_usage') throw Error(command);
      if (args.enable) {
        writes++;
        if (failWrite) throw Error('disk full');
        enabled = true;
      }
      return enabled;
    },
  };
  const { mountWelcome } = await import('/src/app/welcome.ts');
  const canvas = document.createElement('canvas');
  const noop = () => {};
  const scene = { getDomElement: () => canvas, supportsOrbit: true, playFocusMotion: noop, playShellTap: noop };
  const permissions = { platform, bundled: true, ready: false, accessibility: false, hookActive: false };
  const tour = mountWelcome(document.body, scene,
    () => settings, key => key,
    async patch => { if (patch.onboardingCompleted) completed++; if (patch.onboardingShown) settings.onboardingShown = true; },
    async () => {
      if (failOpen) throw Error('open failed');
      tour.settingsVisibility(true);
    }, permissions, noop);
  const root = document.querySelector('.welcome');
  const [egg, , skip, , action] = root.querySelectorAll('button');
  const check = (value, reason) => { if (!value) throw Error(reason + ' at ' + root.dataset.step); };
  const step = name => check(root.dataset.step === 'welcome' + name && !root.hidden, name);
  const delay = window.setTimeout.bind(window);
  window.setTimeout = fn => delay(fn, 0);
  const settle = () => new Promise(resolve => delay(resolve, 35));
  async function toMenu() {
    for (let i = 0; i < 3; i++) { egg.click(); await settle(); }
    step('Drag');
    tour.beginGesture()(true);
    await settle();
    step('Pet');
    scene.onHeadStroke();
    await settle();
    if (platform === 'macos') {
      const active = { ...permissions, ready: true, hookActive: true };
      const granted = { ...active, accessibility: true };
      if (++attempt === 1) {
        step('Input');
        check(settings.onboardingShown && !completed && !requests.length, 'first display');
        const host = document.createElement('div');
        const restarted = { getDomElement: () => document.createElement('canvas') };
        mountWelcome(host, restarted, () => settings, key => key, noop, noop, permissions, noop);
        check(host.querySelector('.welcome').hidden && !restarted.hatch, 'interrupted restart');
        window.dispatchEvent(new Event('focus'));
        tour.refreshPermissions(permissions);
        step('Input');
        await action.onclick();
        step('Input');
        check(action.innerText === 'openSystem' && skip.innerText === 'welcomeLater', 'denied');
        tour.refreshPermissions({ ...permissions, ready: true });
        step('Input');
        check(root.innerText.includes('permissionRestart'), 'restart required');
        tour.refreshPermissions(active);
        step('Privacy');
        await action.onclick();
        step('Privacy');
        tour.refreshPermissions(granted);
        check(requests.join(',') === 'input_monitoring,accessibility', 'request order');
      } else if (attempt === 2) {
        step('Menu');
        tour.refreshPermissions(active);
      } else if (attempt === 3) {
        step('Privacy');
        skip.click();
        tour.refreshPermissions({ platform });
      } else {
        step('Input');
        check(action.innerText === 'welcomeCheck', 'unknown');
        await action.onclick();
        tour.refreshPermissions(permissions);
        step('Input');
        skip.click();
        step('Privacy');
        skip.click();
        check(requests.length === 2, 'unexpected prompt');
      }
    }
    step('Menu');
  }

  await toMenu();
  tour.menu(false, () => tour.menuClosed());
  step('Menu');
  tour.menu(true, () => tour.menuClosed(false));
  await settle();
  step('Menu');
  failOpen = true;
  await action.onclick();
  step('Menu');
  check(root.innerText.includes('actionError'), 'missing failure');
  failOpen = false;
  await tour.visitSettings();
  tour.settingsVisibility(false);
  step('Menu');
  tour.menu(true, () => {
    void tour.visitSettings();
    tour.menuClosed();
  });
  await settle();
  window.dispatchEvent(new Event('focus'));
  check(root.hidden && !completed, 'premature finish');
  tour.settingsVisibility(false);
  step('Orbit');
  await tour.visitSettings();
  tour.settingsVisibility(false);
  step('Orbit');
  skip.click();
  await settle();
  step('Usage');
  check(!writes, 'default consent');
  failWrite = true;
  await action.onclick();
  check(root.innerText.includes('usageError') && !enabled, 'false success');
  skip.click();
  step('Explore');
  await tour.visitSettings('music');
  tour.settingsVisibility(false);
  step('Explore');
  skip.click();
  check(completed === 1, 'finish');

  window.dispatchEvent(new StorageEvent('storage', { key: 'taenggeu.replayWelcome', newValue: '1' }));
  await toMenu();
  scene.supportsOrbit = false;
  await action.onclick();
  check(root.hidden && completed === 1, 'direct settings');
  tour.settingsVisibility(false);
  await settle();
  step('Usage');
  skip.click();
  step('Explore');
  check(writes === 1 && !enabled, 'skip changed consent');
  tour.replay();
  await toMenu();
  await action.onclick();
  tour.settingsVisibility(false);
  await settle();
  step('Usage');
  failWrite = false;
  await action.onclick();
  check(root.innerText.includes('usageStarted') && enabled, 'opt in');
  skip.click();
  step('Explore');
  tour.replay();
  await toMenu();
  tour.menu(true, () => tour.menuClosed());
  await settle();
  step('Explore');
  check(enabled && writes === 2, 'replay changed consent');
  tour.replay();
  skip.click();
  check(root.hidden && completed === 2, 'skip tour');
  return 'passed';
}

const server = await createServer({ server: { port: 0, strictPort: false }, plugins: [{
  name: 'welcome-test',
  configureServer(app) {
    app.middlewares.use('/tour-test', (_, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><body></body>');
    });
  },
}] });
const browser = async (...args) => (await promisify(execFile)('agent-browser',
  ['--session', 'welcome-' + process.pid, ...args])).stdout.trim();
try {
  await server.listen();
  for (const platform of ['macos', 'windows']) {
    await browser('open', server.resolvedUrls.local[0] + 'tour-test?' + platform);
    const result = await browser('eval', '(' + exercise.toString() + ')("' + platform + '")');
    assert.equal(JSON.parse(result), 'passed');
    console.log(platform, 'passed');
  }
} finally {
  await browser('close');
  await server.close();
}
