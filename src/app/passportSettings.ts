import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../platform/bridge';
import {
  clearSyncSession,
  createPassport,
  getSyncState,
  managePassport,
  redeemPassport,
  saveSyncSession,
  setSyncPreferences,
  syncNow,
  type ManagedDevice,
  type SyncStateFile,
} from '../sync/client';
import { cloudText as t, type CloudKey } from '../sync/copy';
import { renderPassportCardCanvas, savePrivateFile } from '../sync/passportCard';

export function bindPassportSettings(): () => void {
  const el = (id: string) => document.getElementById('passport-' + id)!;
  const input = (id: string) => el(id) as HTMLInputElement;
  const section = el('section');
  let state: SyncStateFile | undefined;
  let devices: ManagedDevice[] = [];
  let fresh = '';
  let busy = false;
  let message: CloudKey | undefined;
  let savedBase = '';
  const consent = input('consent');
  const address = input('api-base');
  const confirm = input('confirm');
  const verify = input('verify');
  consent.checked = false;
  el('auto-row').hidden = !isTauriRuntime;

  function render() {
    section.querySelectorAll<HTMLElement>('[data-cloud]').forEach((node) => {
      node.textContent = t(node.dataset.cloud as CloudKey);
    });
    section.querySelectorAll<HTMLInputElement>('[data-field]').forEach((node) => {
      node.placeholder = t(node.dataset.field as CloudKey);
      node.setAttribute('aria-label', node.placeholder);
    });
    const user = state?.passport;
    if (state && savedBase !== state.apiBase) {
      address.value = savedBase = state.apiBase;
      consent.checked = false;
    }
    el('guest').hidden = !!user;
    el('member').hidden = !user;
    input('auto').checked = !!state?.automatic;
    input('telemetry-toggle').checked = !!state?.telemetryEnabled;
    el('member-name').textContent = user
      ? user.nickname +
        ' · ' +
        t('last') +
        ' ' +
        (user.lastSyncAt ? new Date(user.lastSyncAt).toLocaleString(document.documentElement.lang) : '—')
      : '';
    el('fresh-code-box').hidden = !fresh;
    el('fresh-code').textContent = fresh;
    el('status').textContent = message ? t(message) : '';
    el('status').hidden = !message;
    el('list').replaceChildren(
      ...devices.map((device) => {
        const row = document.createElement('div');
        row.className = 'settings-row';
        const revoke = document.createElement('button');
        revoke.textContent = t('revoke');
        revoke.onclick = () => run(() => manage('revoke', device.id));
        row.append(
          device.platform +
            ' · ' +
            device.id.slice(-8) +
            (device.id === state?.deviceId ? ' · ' + t('current') : '') +
            (device.last_sync_at ? ' · ' + new Date(device.last_sync_at).toLocaleDateString() : ''),
          revoke,
        );
        return row;
      }),
    );
    section
      .querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button')
      .forEach((node) => (node.disabled = busy || !state));
    input('telemetry-toggle').disabled = busy || !state || address.value !== savedBase;
    address.disabled = input('api-save').disabled = busy || !!user || !state;
    input('create').disabled = input('login').disabled =
      busy || !consent.checked || address.value !== savedBase || !state;
    input('destroy').disabled = busy || confirm.value !== 'DELETE';
  }

  async function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    message = undefined;
    render();
    try {
      await work();
      message ??= 'done';
    } catch {
      message = fresh && !state?.passport ? 'locked' : 'error';
    } finally {
      busy = false;
      render();
    }
  }
  function reset() {
    fresh = verify.value = confirm.value = '';
    consent.checked = false;
    devices = [];
    el('confirm-box').hidden = true;
    section.querySelector('details')!.open = false;
  }
  async function manage(action: string, target?: string) {
    const result = await managePassport(action, verify.value, target);
    const data = result.data;
    if (data.devices) devices = data.devices;
    if (action === 'export') await savePrivateFile('json', JSON.stringify(data, null, 2));
    if (action === 'revoke') devices = devices.filter((device) => device.id !== target);
    if (data.signedOut) {
      reset();
      state = await clearSyncSession();
    }
    if (data.passportCode && data.accessToken && data.refreshToken) {
      reset();
      fresh = data.passportCode;
      try {
        state = await saveSyncSession({
          ...result.state.passport!,
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
        });
      } catch {
        message = 'locked';
      }
    }
  }

  consent.onchange = confirm.oninput = render;
  address.oninput = () => { consent.checked=false; render(); };
  el('api-save').onclick = () =>
    run(async () => {
      state = await setSyncPreferences({ apiBase: address.value, telemetryEnabled: false });
      address.value = state.apiBase;
    });
  el('create').onclick = () =>
    run(async () => {
      const result = await createPassport(input('nickname').value);
      fresh = result.passportCode;
      state = result.state;
      input('nickname').value = '';
    });
  el('login').onclick = () =>
    run(async () => {
      state = await redeemPassport(input('redeem-code').value);
      input('redeem-code').value = '';
    });
  el('sync-now').onclick = () =>
    run(async () => {
      state = await syncNow();
      if (state.queue?.pending.length) message = 'pending';
      window.dispatchEvent(new Event('taenggeu:collection-changed'));
    });
  el('logout').onclick = () =>
    run(async () => {
      state = await clearSyncSession();
      reset();
    });
  el('copy-code').onclick = () => run(() => navigator.clipboard.writeText(fresh));
  el('save-card').onclick = () =>
    run(() =>
      savePrivateFile(
        'png',
        renderPassportCardCanvas({
          nickname: state!.passport!.nickname,
          passportCode: fresh,
        })
          .toDataURL()
          .split(',')[1],
      ),
    );
  el('hide').onclick = () => {
    fresh = '';
    render();
  };
  for (const action of ['rotate', 'devices', 'logoutAll', 'export']) {
    el(action).onclick = () => run(() => manage(action));
  }
  el('delete').onclick = () => {
    el('confirm-box').hidden = false;
    confirm.focus();
  };
  el('cancel').onclick = () => {
    confirm.value = '';
    el('confirm-box').hidden = true;
    render();
  };
  el('destroy').onclick = () => run(() => manage('delete', confirm.value));
  for (const [id, key] of [
    ['auto', 'automatic'],
    ['telemetry-toggle', 'telemetryEnabled'],
  ] as const) {
    input(id).onchange = () => {
      const enabled = input(id).checked;
      void run(async () => {
        state = await setSyncPreferences({ [key]: enabled });
      });
    };
  }
  async function reload() {
    try {
      state = await getSyncState();
    } catch {
      message = 'error';
    }
    render();
  }
  section.hidden = false;
  render();
  void reload();
  if (isTauriRuntime)
    void listen('cloud-changed', () => {
      if (!busy) void reload();
    });
  return render;
}
