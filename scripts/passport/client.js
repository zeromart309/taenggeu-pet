import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime, openSettings } from '../../src/platform/bridge';
export const real = location.origin === 'http://127.0.0.1:15125';
if (!import.meta.env.DEV || (!real && location.origin !== 'http://127.0.0.1:15124'))
  throw Error('Isolated DEV only');
const key = 'dev.taenggeu.passport124.' + (real ? 'mail.' : '');
const read = (k, d = null) => JSON.parse(localStorage.getItem(key + k) ?? 'null') ?? d;
const write = (k, v) => localStorage.setItem(key + k, JSON.stringify(v));
const device = read('device', crypto.randomUUID());
write('device', device);
export const mailHint = () => read('mailHint', 'unconfigured');
export const member = () => read('profile');
export const owner = () => member()?.id ?? 'guest';
export const option = (k) => read(owner() + k, false);
export const opt = (k, v) => write(owner() + k, v);
export const offline = () => !real && read('offline', false);
export const now = () => Date.now() + (real ? 0 : read('offset', 0));
export function refresh() {
  window.dispatchEvent(new Event('passport-render'));
}
window.addEventListener('storage', (e) => {
  if (e.key === key + 'profile' && JSON.parse(e.oldValue ?? 'null')?.id !== member()?.id) {
    window.dispatchEvent(new Event('taenggeu:account-change'));
    window.dispatchEvent(new Event('taenggeu:preferences-restored'));
  }
  if (e.key?.startsWith(key)) refresh();
});
export function requirePass(destination) {
  if (member()) return false;
  void openSettings('lab-' + destination);
  return true;
}
async function post(op, body = {}) {
  if (offline() && !['clock', 'logout'].includes(op)) throw Error('offline');
  const res = await fetch('/__passport/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, body: { ...body, device } }),
    signal: AbortSignal.timeout(real ? 25000 : 6000),
  });
  const result = await res.json();
  if (result.error) throw Error(result.error);
  if (real && typeof result.configured === 'boolean')
    write('mailHint', !result.configured ? 'unconfigured' : result.testMode ? 'testSender' : 'real');
  write('offset', result.offset);
  return result;
}
async function partition(profile, extra = {}) {
  if (!isTauriRuntime) return {};
  return invoke('passport_partition', {
    id: profile?.id ?? 'guest',
    rewards: profile?.rewards ?? {},
    preferences: null,
    details: null,
    share: false,
    ...extra,
  });
}
function notify(profile, fresh) {
  if (fresh?.length) {
    const pending = read(profile.id + 'notice', []);
    write(profile.id + 'notice', [...new Set([...pending, ...fresh])]);
    if (fresh.includes(30)) write(profile.id + 'celebrate', true);
  }
}
export function notice() {
  const list = option('notice') || [];
  if (list.length) opt('notice', []);
  return list;
}
async function select(profile) {
  const previous = owner();
  await partition(profile);
  write('profile', profile);
  if (previous !== owner()) {
    window.dispatchEvent(new Event('taenggeu:account-change'));
    window.dispatchEvent(new Event('taenggeu:preferences-restored'));
  }
  refresh();
}
async function sync() {
  const profile = member();
  if (!profile) return;
  const share = option('stats');
  const { details, rewards, preferences } = await partition(profile, { share });
  const last = option('lastPrefs');
  const prefs = option('prefs');
  const edited = prefs && last && JSON.stringify(preferences) !== last;
  const result = await post('sync', {
    id: profile.id,
    share,
    rewards,
    details: share ? details : null,
    pull: prefs && !edited,
    preferences: edited ? preferences : null,
  });
  notify(profile, result.fresh);
  const next = await partition(result.profile, {
    details: result.details ?? {},
    preferences: result.preferences ?? null,
  });
  if (prefs) {
    if (!edited && !result.preferences && preferences) await post('sync', { id: profile.id, preferences });
    opt('lastPrefs', JSON.stringify(next.preferences) ?? null);
  }
  write('profile', result.profile);
}
function queueVisit() {
  const p = member();
  if (!p) return;
  const visits = option('visits') || {};
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: p.zone }).format(now());
  if (!p.dates.includes(date) && !visits[date]) {
    visits[date] = now();
    opt('visits', visits);
  }
}
export function request(op, body = {}) {
  return navigator.locks.request(key + 'identity', async () => {
    try {
      if (real && ['offline', 'mail', 'clock'].includes(op)) throw Error('invalid');
      if (op === 'offline') {
        write('offline', !offline());
        if (offline()) {
          refresh();
          return;
        }
        op = 'visit';
      }
      if (op === 'logout') {
        if (!offline()) await sync().catch(() => {});
        await post('logout').catch(() => {});
        await select(null);
        return;
      }
      if (op === 'clock') {
        await post('clock', body);
        op = 'visit';
        body = {};
      }
      if (op === 'visit') {
        if (!member()) {
          await partition(null);
          if (!offline()) {
            await post('status');
            write('unreachable', false);
          }
          refresh();
          return;
        }
        queueVisit();
        if (offline()) {
          refresh();
          return;
        }
        body.visits = Object.values(option('visits') || {});
      }
      const result = await post(op, body);
      if (result.profile) {
        notify(result.profile, result.fresh);
        await select(result.profile);
        if (op === 'visit') opt('visits', {});
        // Issued secrets must remain available even if optional sync fails.
        try {
          await sync();
        } catch (e) {
          if (e.message === 'expired') throw e;
          console.warn('Sync deferred');
        }
      }
      write('unreachable', false);
      refresh();
      return result;
    } catch (e) {
      if (e.message === 'expired') await select(null);
      if (e instanceof TypeError || e.name === 'TimeoutError') {
        write('unreachable', true);
        refresh();
        throw Error('offline');
      }
      throw e;
    }
  });
}
export const disconnected = () => offline() || read('unreachable', false);
export const pendingDays = () => Object.keys(option('visits') || {}).length;
export function watch() {
  const tick = () => request('visit').catch(() => {});
  tick();
  setInterval(tick, 30000);
  for (const event of ['online', 'pageshow', 'focus', 'visibilitychange'])
    window.addEventListener(event, tick);
}
