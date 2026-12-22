import { listen } from '@tauri-apps/api/event';
import {
  getSettings,
  getWindowsAutostart,
  setWindowsAutostart,
  updatePreferences,
  isTauriRuntime,
} from '../platform/bridge';
import { getSyncState, setSyncPreferences, type SyncStateFile } from '../sync/client';
import {
  decide,
  pendingIntent,
  systemKeys,
  type Adapter,
  type Intent,
  type SystemKey,
} from '../sync/deviceIntent';
import { cloudText } from '../sync/copy';
import { options, preferenceKey, parsePreferences } from '../engine/renderPolicy';
import { effectKeys, effectOn } from './badges';
import { preference } from './focusCopy';
import { habits, defaults } from '../state/focus';

type Values = Record<string, unknown>;
const windows = /^Win/.test(navigator.platform);
const adapter: Adapter = {
  async read(key) {
    if (key === 'autostart') return windows ? getWindowsAutostart() : undefined;
    if (key === 'cursorRestoreOnQuit' && !windows) return undefined;
    return (await getSettings())[key];
  },
  async write(key, enabled) {
    if (key === 'autostart') {
      const actual = await setWindowsAutostart(enabled);
      const input = document.querySelector<HTMLInputElement>('#autostart');
      if (input) input.checked = actual;
      return actual;
    }
    return (await updatePreferences({ [key]: enabled }))[key];
  },
};
const renderKey = (s: string) => 'render' + s[0].toUpperCase() + s.slice(1);
function localOptions() {
  const values: Values = {};
  for (const k of effectKeys) values[k] = effectOn(k);
  for (const k of ['custom' as const, ...habits]) {
    const p = preference(k);
    values[k + 'Minutes'] = p.minutes;
    if (k !== 'custom') values[k + 'Enabled'] = p.enabled;
  }
  if (windows) {
    const prefs = parsePreferences(localStorage.getItem(preferenceKey));
    for (const key of Object.keys(options) as (keyof typeof options)[]) values[renderKey(key)] = prefs[key];
  }
  return values;
}
export function restoreLocal(values: Values, background = false) {
  if (!background)
    values = {
      albumMotion: true,
      albumNotice: true,
      albumSound: true,
      customMinutes: 30,
      ...Object.fromEntries(
        habits.flatMap((k) => [
          [k + 'Minutes', defaults[k]],
          [k + 'Enabled', false],
        ]),
      ),
      ...values,
    };
  function put(key: string, value: string) {
    if (localStorage.getItem(key) === value) return;
    localStorage.setItem(key, value);
    if (background) window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }));
  }
  for (const k of effectKeys)
    if (typeof values[k] === 'boolean') put('taenggeu.' + k, values[k] ? 'on' : 'off');
  for (const k of ['custom' as const, ...habits]) {
    const p = preference(k);
    const n = Number(values[k + 'Minutes']);
    if (Number.isInteger(n) && n >= 1 && n <= 240) put(p.key, String(n));
    if (typeof values[k + 'Enabled'] === 'boolean') put(p.key + '.enabled', String(values[k + 'Enabled']));
  }
  if (windows) {
    const prefs = parsePreferences(localStorage.getItem(preferenceKey));
    for (const key of Object.keys(options) as (keyof typeof options)[]) {
      const choice = values[renderKey(key)] ?? (background ? prefs[key] : options[key][0]);
      if (typeof choice === 'string' && (options[key] as readonly string[]).includes(choice))
        Object.assign(prefs, { [key]: choice });
    }
    put(preferenceKey, JSON.stringify(prefs)); // Leave local executable names intact.
  }
  window.dispatchEvent(new Event('taenggeu:preferences-restored'));
}
function intent(state: SyncStateFile, key: SystemKey): Intent | undefined {
  const enabled = state.baseline?.extra?.[key];
  if (!state.passport || typeof enabled !== 'boolean' || state.preferences?.values[key] !== enabled) return;
  return {
    owner: state.owner,
    deviceId: state.deviceId,
    key,
    enabled,
    revision: state.baseline?.clocks?.[key] ?? 0,
  };
}

let owner: string | undefined;
let last: Values = {};
function rememberPreferences() {
  if (owner === undefined) return;
  const snapshot = localOptions();
  const preferences: Values = {};
  for (const [key, v] of Object.entries(snapshot)) if (last[key] !== v) preferences[key] = v;
  if (!Object.keys(preferences).length) return;
  const expected = owner;
  return setSyncPreferences({ owner: expected, preferences })
    .then(() => {
      if (owner === expected) last = snapshot;
    })
    .catch(console.error);
}

export function bindPortablePreferences(translate: (key: string) => string) {
  if (!isTauriRuntime) return;
  const host = document.createElement('div');
  host.hidden = true;
  host.className = 'pass-box pass-device';
  document.getElementById('passport-notice')!.after(host);
  let generation = 0;
  async function refresh() {
    const current = ++generation;
    owner = undefined;
    host.hidden = true;
    host.replaceChildren();
    let s = await getSyncState();
    if (!s.preferences || current !== generation) return; // Old native preview.
    if (!s.preferences.initialized) {
      const seed = localOptions();
      for (const key of systemKeys) {
        const value = await adapter.read(key).catch(() => undefined);
        if (value !== undefined) seed[key] = value;
      }
      if (current !== generation) return;
      s = await setSyncPreferences({ owner: s.owner, seed: true, preferences: seed });
    }
    if (current !== generation || !s.preferences) return;
    owner = s.owner;
    restoreLocal(s.preferences.values);
    last = localOptions();
    if (!s.passport) return;
    for (const key of systemKeys) {
      const choice = intent(s, key);
      if (!choice || !(await pendingIntent(choice, adapter, localStorage).catch(() => false))) continue;
      if (current !== generation) return;
      const row = document.createElement('div');
      row.className = 'pass-actions';
      const label = document.createElement('strong');
      label.textContent = translate(key) + ' · ' + cloudText(choice.enabled ? 'requestOn' : 'requestOff');
      row.append(label);
      let deciding = false;
      for (const allow of [true, false]) {
        const btn = document.createElement('button');
        btn.textContent = cloudText(allow ? 'applyHere' : 'keepHere');
        btn.onclick = async () => {
          if (deciding) return;
          deciding = true;
          const controls = row.querySelectorAll('button');
          controls.forEach((b) => (b.disabled = true));
          try {
            await decide(choice, allow, async () => intent(await getSyncState(), key), adapter, localStorage);
            row.remove();
            host.hidden = !host.childElementCount;
          } catch {
            deciding = false;
            label.textContent = translate(key) + ' · ' + cloudText('systemFailed');
            controls.forEach((b) => (b.disabled = false));
          }
        };
        row.append(btn);
      }
      host.append(row);
      host.hidden = false;
    }
  }
  const reload = () => void refresh().catch(console.error);
  void listen('device-preference-changed', reload);
  window.addEventListener('taenggeu:account-change', reload);
  window.addEventListener('taenggeu:option-edit', () => void rememberPreferences());
  new MutationObserver(reload).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['lang'],
  });
  reload();
}
