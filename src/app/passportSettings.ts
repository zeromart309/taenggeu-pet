import { invoke } from '@tauri-apps/api/core';
import { badgeIds } from './badges';
import { fullSets } from './rewardState';
import rewards from '../workshop/rewards.json';
import './passport.css';
import { bindPortrait } from './passportPortrait';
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
  type PassportSession,
  type SyncStateFile,
} from '../sync/client';
import { cloudText as t, type CloudKey } from '../sync/copy';
import { renderPassportCardCanvas, savePrivateFile } from '../sync/passportCard';

export function bindPassportSettings(translate: (key: string) => string, collected: () => ReadonlySet<string>) {
  const portraits = bindPortrait(translate, collected);
  const el = (id: string) => document.getElementById('passport-' + id)!;
  const input = (id: string) => el(id) as HTMLInputElement;
  const section = el('section');
  let state: SyncStateFile | undefined;
  let devices: ManagedDevice[] = [];
  let fresh = '';
  let revealed = false;
  let issuedDate = '';
  let issuedName = '';
  let unsavedSession = false;
  async function persistIssued(code: string, session: PassportSession) {
    // Issuance cannot be replayed. Keep the card available in memory even
    // when the OS refuses to persist the session.
    reset();
    issuedName = session.nickname;
    fresh = code;
    issuedDate = new Date().toISOString().slice(0, 10);
    try {
      state = await saveSyncSession(session);
    } catch {
      unsavedSession = true;
      message = 'locked';
    }
  }
  function maskCode() {
    if (!revealed) return;
    revealed = false;
    render();
  }
  window.addEventListener('blur', maskCode);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) maskCode();
  });
  let busy = false;
  let message: CloudKey | undefined;
  let savedBase = '';
  const consent = input('consent');
  const address = input('api-base');
  const confirm = input('confirm');
  const verify = input('verify');
  let existing = false;
  const management = el('management') as HTMLDetailsElement;
  const tab = document.getElementById('tab-myTaenggeu')!;
  function setExpanded(id: 'account' | 'picker', expanded: boolean) {
    el(id).hidden = !expanded;
    el(id + '-toggle').setAttribute('aria-expanded', String(expanded));
    if (!expanded && id === 'account') clearPrivateInputs();
  }
  for (const id of ['account', 'picker'] as const) {
    el(id + '-toggle').onclick = () => setExpanded(id, el(id).hidden);
  }

  function navigate(target: string) {
    if (!target) return false;
    const node = document.getElementById(target);
    const anchor = section.contains(node) ? node : null;
    const legacy = ['passport', 'section-passport', 'cloud-sync', 'sync', 'my/passport',
      'myTaenggeu/passport', 'panel-passport', 'tab-passport', 'passport-shortcut'];
    if (!legacy.includes(target) && !anchor) return false;
    tab.click();
    const picker = target === 'passport-portrait' || target === 'passport-picker-toggle' || el('picker').contains(anchor);
    setExpanded(picker ? 'picker' : 'account', true);
    if (anchor) {
      const details = anchor.closest('details');
      if (details && !details.closest('[hidden]')) details.open = true;
      if (['passport-redeem-code', 'passport-login', 'passport-existing'].includes(target) && !existing) selectMode(true);
      if (['passport-nickname', 'passport-create', 'passport-new'].includes(target) && existing) selectMode(false);
    }
    if (anchor && !anchor.closest('[hidden]') && anchor !== section) {
      anchor.scrollIntoView({ block: 'center' });
    } else {
      window.scrollTo(0, 0);
    }
    return true;
  }

  function selectMode(login: boolean) {
    existing = login;
    el('new-field').hidden = el('create').hidden = login;
    el('existing-field').hidden = el('login').hidden = !login;
    el('new').setAttribute('aria-pressed', String(!login));
    el('existing').setAttribute('aria-pressed', String(login));
    consent.checked = false;
    input('redeem-code').value = '';
    message = undefined;
    render();
  }
  el('new').onclick = () => selectMode(false);
  el('existing').onclick = () => selectMode(true);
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
    // Rotation invalidates the previous session before Keychain persistence.
    const user = unsavedSession ? undefined : state?.passport;
    el('account-toggle').textContent = t(user ? 'account' : 'access');
    if (state && savedBase !== state.apiBase) {
      address.value = savedBase = state.apiBase;
      consent.checked = false;
    }
    el('guest').hidden = !!user || !!fresh;
    el('member').hidden = !user;
    input('auto').checked = !!state?.automatic;
    input('telemetry-toggle').checked = !!state?.telemetryEnabled;
    el('logout').hidden = !state?.passport || (unsavedSession && !!fresh);
    el('host').textContent = savedBase;
    el('member-name').textContent = user?.nickname || issuedName || t('welcome');
    const queue = state?.queue;
    el('summary').textContent = !user
      ? t('hint')
      : state?.automatic && (queue?.retry ?? 0) * 1000 > Date.now()
        ? t('retry')
        : queue?.pending.length
          ? t('pending')
          : state?.automatic
            ? t('enabled')
            : t('manual');
    if (unsavedSession && message !== 'locked') el('summary').textContent = t('locked');
    el('last').textContent = user?.lastSyncAt
      ? t('last') + ' · ' + new Date(user.lastSyncAt).toLocaleString(document.documentElement.lang)
      : t('never');
    el('fresh-code-box').hidden = !fresh;
    el('reveal').textContent = t(revealed ? 'mask' : 'show');
    el('reveal').setAttribute('aria-pressed', String(revealed));
    el('fresh-code').textContent = revealed ? fresh : fresh ? 'TAENG-••••-••••-••••' : '';
    section.setAttribute('aria-busy', String(busy));
    el('status').classList.toggle(
      'pass-error',
      !!message && ['error', 'copyError', 'saveError', 'locked'].includes(message),
    );
    el('status').textContent = message ? t(message) : '';
    el('status').hidden = !message;
    el('list').replaceChildren(
      ...devices.map((device) => {
        const row = document.createElement('div');
        row.className = 'pass-line';
        const revoke = document.createElement('button');
        revoke.textContent = t('revoke');
        revoke.onclick = () => run(() => manage('revoke', device.id));
        row.append(
          device.platform +
            ' · ' +
            device.id.slice(-8) +
            (device.id === state?.deviceId ? ' · ' + t('current') : '') +
            (device.last_sync_at
              ? ' · ' + new Date(device.last_sync_at).toLocaleDateString(document.documentElement.lang)
              : ''),
          revoke,
        );
        return row;
      }),
    );
    section
      .querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button')
      .forEach((node) => (node.disabled = busy || !state));
    input('picker-toggle').disabled = input('account-toggle').disabled = busy;
    portraits.render(busy);
    input('telemetry-toggle').disabled = busy || !state || address.value !== savedBase;
    address.disabled = input('api-save').disabled = busy || !!state?.passport || !state || !!fresh;
    input('create').disabled = input('login').disabled =
      busy || !consent.checked || address.value !== savedBase || !state;
    input('login').disabled ||= !input('redeem-code').value.trim();
    for (const action of ['rotate', 'logoutAll', 'devices', 'export', 'delete'])
      input(action).disabled ||= !verify.value.trim();
    for (const button of el('list').querySelectorAll('button')) button.disabled ||= !verify.value.trim();
    input('destroy').disabled = busy || !verify.value.trim() || confirm.value !== 'DELETE';
  }

  async function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    message = undefined;
    render();
    try {
      await work();
      message ??= 'done';
    } catch (error) {
      message = error === 'Cancelled' ? 'cancelled' : fresh && !state?.passport ? 'locked' : 'error';
    } finally {
      busy = false;
      render();
    }
  }
  function reset() {
    revealed = false;
    unsavedSession = false;
    fresh = issuedName = verify.value = confirm.value = '';
    consent.checked = false;
    devices = [];
    el('confirm-box').hidden = true;
    management.open = false;
  }
  async function manage(action: string, target?: string) {
    const result = await managePassport(action, verify.value, target);
    const data = result.data;
    if (data.devices && management.open) devices = data.devices;
    if (action === 'export') await savePrivateFile('json', JSON.stringify(data, null, 2));
    if (action === 'revoke') devices = devices.filter((device) => device.id !== target);
    if (data.signedOut) {
      reset();
      state = await clearSyncSession();
    }
    if (data.passportCode && data.accessToken && data.refreshToken) {
      await persistIssued(data.passportCode, {
        ...result.state.passport!,
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
      });
    }
  }

  consent.onchange = confirm.oninput = verify.oninput = input('redeem-code').oninput = render;
  function clearManagement() {
    verify.value = confirm.value = '';
    devices = [];
    el('confirm-box').hidden = true;
  }
  management.ontoggle = () => {
    if (!management.open) {
      clearManagement();
      render();
    }
  };
  function clearPrivateInputs() {
    input('redeem-code').value = '';
    clearManagement();
    management.open = false;
    revealed = false;
    consent.checked = false;
    render();
  }
  new MutationObserver(() => {
    if (tab.getAttribute('aria-selected') === 'false') clearPrivateInputs();
  }).observe(tab, { attributes: true, attributeFilter: ['aria-selected'] });
  address.oninput = () => {
    consent.checked = false;
    render();
  };
  el('api-save').onclick = () =>
    run(async () => {
      state = await setSyncPreferences({ apiBase: address.value, telemetryEnabled: false });
      address.value = state.apiBase;
    });
  el('form').onsubmit = (event) => {
    event.preventDefault();
    if (input(existing ? 'login' : 'create').disabled) return;
    void run(async () => {
      if (existing) {
        state = await redeemPassport(input('redeem-code').value);
        unsavedSession = false;
        input('redeem-code').value = '';
        return;
      }
      const result = await createPassport(input('nickname').value);
      input('nickname').value = '';
      await persistIssued(result.passportCode, result.session);
    });
  };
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
  el('reveal').onclick = () => {
    revealed = !revealed;
    message = undefined;
    render();
  };
  el('copy-code').onclick = () =>
    run(async () => {
      try {
        await navigator.clipboard.writeText(fresh);
        message = 'copied';
      } catch {
        message = 'copyError';
      }
    });
  el('save-card').onclick = () =>
    run(async () => {
      message = 'saving';
      revealed = false;
      render();
      try {
        const [ids, parts] = isTauriRuntime
          ? await invoke<[string[], string[]]>('reward_state')
          : [[], [...collected()]];
        const count = badgeIds.filter(id => ids.includes(id)).length;
        const sets = fullSets(rewards, new Set(parts)).length;
        const total = new Set(Object.values(rewards)).size;
        const canvas = await renderPassportCardCanvas({
          progress: translate('myAchievements') + ' ' + count + '/' + badgeIds.length +
            '   ·   ' + translate('albumSets') + ' ' + sets + '/' + total,
          nickname: issuedName,
          passportCode: fresh,
          issuedDate,
          portrait: portraits.portrait,
        });
        await savePrivateFile('png', canvas.toDataURL().split(',')[1]);
        message = isTauriRuntime ? 'saved' : 'download';
      } catch (error) {
        message = error === 'Cancelled' ? 'cancelled' : 'saveError';
      }
    });
  el('hide').onclick = () => {
    fresh = issuedName = '';
    revealed = false;
    message = undefined;
    if (unsavedSession) {
      selectMode(true);
      input('redeem-code').focus();
    } else {
      render();
      input('sync-now').focus();
    }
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
      window.dispatchEvent(new Event('taenggeu:collection-changed'));
    });
  return { render, navigate };
}
