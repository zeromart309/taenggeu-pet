import { animateCard, bindCardDismiss, notifySettings } from './settingsFeedback';
import { invoke } from '@tauri-apps/api/core';
import './passport.css';
import { bindPortrait } from './passportPortrait';
import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../platform/bridge';
import {
  clearSyncSession,
  createPassport,
  recoverPassport,
  requestRecoverCode,
  getSyncState,
  identity,
  passportDetails,
  publicPassportId,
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
import { attachFoil, renderPassportCardCanvas, savePassportFile } from '../sync/passportCard';

export function bindPassportSettings(
  translate: (key: string) => string,
  collected: () => ReadonlySet<string>,
) {
  const portraits = bindPortrait(translate, collected, (portrait) =>
    run(async () => {
      state = await identity({ portrait });
      setExpanded('picker', false);
    }),
  );
  const el = (id: string) => document.getElementById('passport-' + id)!;
  const input = (id: string) => el(id) as HTMLInputElement;
  const section = el('section');
  let state: SyncStateFile | undefined;
  let details: Awaited<ReturnType<typeof passportDetails>> | undefined;
  let highlights: { owner: string; ids: string[] } | undefined;
  window.addEventListener('taenggeu:card-highlights', e => {
    highlights = (e as CustomEvent).detail;
  });
  async function loadDetails() {
    if (import.meta.env.DEV && !state?.apiBase.startsWith('http://127.0.0.1:')) return;
    const current = state?.passport;
    if (!current || unsavedSession || details?.userId === current.userId) return;
    try {
      const data = await passportDetails();
      if (!unsavedSession && state?.passport?.userId === data.userId) {
        details = data;
        render();
      }
    } catch { /* An offline member can still view and export a card. */ }
  }
  let devices: ManagedDevice[] = [];
  let fresh = '';
  let correctedAddress = '';
  let revealed = false;
  let issuedSerial = '';
  let issuedName = '';
  let unsavedSession = false;
  let offline = false,
    editing = false,
    refreshing = false;
  const keepsake = el('keepsake') as HTMLDialogElement;
  let previewOwner: string | undefined;
  const modal = el('dialog') as HTMLDialogElement;
  function changed() {
    window.dispatchEvent(new Event('taenggeu:collection-changed'));
    window.dispatchEvent(new Event('taenggeu:account-change'));
  }
  function finish() {
    if (busy) return;
    if (fresh && !window.confirm(t('remind'))) return;
    if (fresh) {
      el('hide').click();
      return;
    }
    editing = false;
    modal.close();
    clearPrivateInputs();
    render();
  }
  modal.oncancel = (e) => {
    e.preventDefault();
    finish();
  };
  el('close').onclick = finish;
  el('member-name').onclick = () => {
    editing = true;
    input('edit-name').value = state?.passport?.nickname ?? '';
    render();
    modal.showModal();
    input('edit-name').focus();
  };
  (el('edit') as HTMLFormElement).onsubmit = (e) => {
    e.preventDefault();
    const nickname = input('edit-name').value.trim();
    if (nickname)
      void run(async () => {
        state = await identity({ nickname });
        editing = false;
        modal.close();
      });
  };
  async function sync() {
    state = await syncNow();
    if (state.queue?.pending.length) message = 'pending';
    changed();
  }
  async function syncAfterLogin() {
    if (!state?.passport) return;
    try {
      // Keep prior per-account opt-outs. Only a new owner needs a default.
      if (!state.choices[state.owner])
        state = await setSyncPreferences({ owner: state.owner, choice: 'auto' });
      if (state.automatic) await sync();
    } catch {
      // Session persistence succeeded. Never discard the newly issued code.
      message = 'syncFailed';
    }
  }
  for (const action of ['undo', 'wear', 'keep']) {
    el(action).onclick = () =>
      run(async () => {
        state = await invoke<SyncStateFile>('resolve_cloud_change', { action });
        changed();
      });
  }
  async function persistIssued(code: string, session: PassportSession) {
    // Issuance cannot be replayed. Keep the card available in memory even
    // when the OS refuses to persist the session.
    reset();
    issuedName = session.nickname;
    fresh = code;
    issuedSerial = publicPassportId(session.userId);
    try {
      state = await saveSyncSession(session, state?.passport?.refreshToken ?? null);
      offline = false;
      changed();
    } catch {
      unsavedSession = true;
      message = 'locked';
      return;
    }
    await syncAfterLogin();
  }
  function maskCode() {
    const login = input('redeem-code');
    if (!revealed && login.type === 'password') return;
    login.type = 'password';
    revealed = false;
    render();
  }
  window.addEventListener('blur', maskCode);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) maskCode();
  });
  let busy = false;
  let message: CloudKey | undefined;
  let recoverNotice: CloudKey | undefined;
  const confirm = input('confirm');
  const verify = input('verify');
  let existing = false, recovering = false;
  const management = el('management') as HTMLDetailsElement;
  const tab = document.getElementById('tab-myTaenggeu')!;
  function setExpanded(id: 'account' | 'picker', expanded: boolean) {
    if (id === 'picker') el(id).hidden = !expanded;
    else if (expanded) {
      render();
      modal.showModal();
      if (state?.passport) void loadDetails();
      else input(existing ? 'redeem-code' : 'nickname').focus();
    } else finish();
    el(id + '-toggle').setAttribute('aria-expanded', String(expanded));
  }
  el('account-toggle').onclick = () => {
    selectMode(false);
    setExpanded('account', true);
  };
  el('picker-toggle').onclick = () => setExpanded('picker', el('picker').hidden);
  modal.onclose = () => {
    el('account-toggle').setAttribute('aria-expanded', 'false');
    clearPrivateInputs();
  };
  el('paste').onclick = () =>
    run(async () => {
      input('redeem-code').value = await navigator.clipboard.readText();
    });
  el('show').onclick = () => {
    const code = input('redeem-code');
    code.type = code.type === 'password' ? 'text' : 'password';
    render();
  };

  function navigate(target: string) {
    if (!target) return false;
    const node = document.getElementById(target);
    const anchor = section.contains(node) ? node : null;
    const legacy = [
      'passport',
      'section-passport',
      'cloud-sync',
      'sync',
      'my/passport',
      'myTaenggeu/passport',
      'panel-passport',
      'tab-passport',
      'passport-shortcut',
    ];
    if (!legacy.includes(target) && !anchor) return false;
    tab.click();
    const picker =
      target === 'passport-portrait' || target === 'passport-picker-toggle' || el('picker').contains(anchor);
    setExpanded(picker ? 'picker' : 'account', true);
    if (anchor) {
      if (anchor.closest('#passport-recover')) selectMode(false, true);
      for (let details = anchor.closest('details'); details; details = details.parentElement?.closest('details') ?? null)
        if (!details.closest('[hidden]')) details.open = true;
      if (['passport-redeem-code', 'passport-login', 'passport-existing'].includes(target) && !existing)
        selectMode(true);
      if (['passport-nickname', 'passport-create', 'passport-new'].includes(target) && (existing || recovering))
        selectMode(false);
    }
    if (anchor && !anchor.closest('[hidden]') && anchor !== section) {
      anchor.scrollIntoView({ block: 'center' });
    } else {
      window.scrollTo(0, 0);
    }
    return true;
  }

  el('recovery-state').onclick = () => {
    const verifyCurrent = details?.emailState === 'unverified';
    security.open = true;
    if (details?.emailState !== 'verified')
      (el(verifyCurrent ? 'confirmEmail' : 'correct') as HTMLDetailsElement).open = true;
    verify.focus();
  };
  function selectMode(login: boolean, recover = false) {
    recovering = recover;
    el('form').hidden = recover;
    el('recover').hidden = !recover;
    el('to-create').hidden = !login && !recover;
    el('to-login').hidden = login;
    el('to-recover').hidden = recover;
    recoverNotice = undefined;
    input('recover-email').value = input('recover-code').value = '';
    existing = login;
    input('create').type = login ? 'button' : 'submit';
    input('login').type = login ? 'submit' : 'button';
    el('email-field').hidden = login;
    input('email').value = '';
    el('extra').hidden = el('join').hidden = login;
    (el('extra') as HTMLDetailsElement).open = false;
    el('new-field').hidden = el('create').hidden = login;
    el('existing-field').hidden = el('login').hidden = !login;

    el('code-tools').hidden = !login;
    input('redeem-code').type = 'password';
    input('redeem-code').value = '';
    message = undefined;
    render();
  }
  el('extra').addEventListener('toggle', () => {
    if (!(el('extra') as HTMLDetailsElement).open && input('email').value) {
      input('email').value = '';
      render();
    }
  });
  input('nickname').oninput = input('email').oninput = () => {
    message = undefined;
    render();
  };
  // Recover: email -> request code -> 6-digit code -> reissue. The reissued
  // code reuses the fresh-code box so it can be viewed, copied or saved.
  input('recover-email').oninput = input('recover-code').oninput = () => {
    message = undefined;
    recoverNotice = undefined;
    render();
  };
  el('recover-send').onclick = () =>
    run(async () => {
      await requestRecoverCode(input('recover-email').value.trim());
      recoverNotice = 'recoverSent';
    });
  (el('recover-form') as HTMLFormElement).onsubmit = (event) => {
    event.preventDefault();
    if (input('recover-submit').disabled) return;
    void run(async () => {
      const email = input('recover-email').value.trim();
      const code = input('recover-code').value.trim();
      const result = await recoverPassport(email, code);
      input('recover-email').value = input('recover-code').value = '';
      recoverNotice = undefined;
      await persistIssued(result.passportCode, result.session);
      if (!unsavedSession) {
        message ??= 'recoverDone';
        void loadDetails();
      }
    });
  };
  const emailForms = ['confirmEmail', 'correct'] as const;
  function clearEmailForms() {
    for (const id of emailForms) {
      input(id + '-email').value = input(id + '-code').value = '';
      (el(id) as HTMLDetailsElement).open = false;
    }
  }
  for (const id of emailForms) {
    const confirming = id === 'confirmEmail';
    const address = input(id + '-email');
    const otp = input(id + '-code');
    address.oninput = () => {
      otp.value = '';
      message = undefined;
      render();
    };
    otp.oninput = render;
    el(id + '-send').onclick = () =>
      run(async () => {
        await manage(confirming ? 'confirmSend' : 'correctSend', address.value.trim());
        message = 'emailCodeSent';
        requestAnimationFrame(() => {
          if (modal.open && (el(id) as HTMLDetailsElement).open) {
            otp.focus({ preventScroll: true });
            el(id + '-submit').scrollIntoView({ block: 'nearest', behavior: 'instant' });
          }
        });
      });
    (el(id + '-form') as HTMLFormElement).onsubmit = (event) => {
      event.preventDefault();
      if (input(id + '-submit').disabled) return;
      void run(async () => {
        const target = address.value.trim();
        await manage(confirming ? 'confirmVerify' : 'correctVerify', target, otp.value);
        if (confirming) {
          clearEmailForms();
          clearManagement();
          details = undefined;
          void loadDetails();
          message = 'emailConfirmed';
        } else if (!unsavedSession) {
          correctedAddress = target;
          message ??= 'recoverDone';
        }
      });
    };
  }
  el('to-create').onclick = () => { selectMode(false); input('nickname').focus(); };
  el('to-login').onclick = () => { selectMode(true); input('redeem-code').focus(); };
  el('to-recover').onclick = () => {
    const email = input('email').value;
    selectMode(false, true);
    input('recover-email').value = email;
    render();
    input('recover-email').focus();
  };
  const wearLogin = document.getElementById('wear-login')!;
  wearLogin.onclick = () => {
    tab.click();
    el('existing').click();
  };
  el('existing').onclick = () => {
    selectMode(true);
    setExpanded('account', true);
    input('redeem-code').focus();
  };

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
    const member = !!user && !fresh && !editing;
    el('account-toggle').textContent = t(user ? 'account' : 'create');
    el('existing').hidden = !!user;
    wearLogin.textContent = t('login');
    wearLogin.hidden = !!user;
    el('show').textContent = t(input('redeem-code').type === 'password' ? 'show' : 'mask');
    el('sync-now').hidden = !user;
    el('edit').hidden = !editing;
    el('danger').hidden = !member;
    el('draft').hidden = !user || !state?.pendingOutfit;
    el('changed').hidden = !user || !state?.undo;
    el('heading').textContent = t(
      editing
        ? 'edit'
        : fresh
          ? 'code'
          : member
              ? 'account'
              : recovering ? 'recover' : existing ? 'existing' : 'create',
    );
    el('picker-toggle').setAttribute('aria-label', t('changePortrait'));
    if (!user) {
      el('picker').hidden = true;
      el('picker-toggle').setAttribute('aria-expanded', 'false');
    }
    el('notice').hidden = !offline && (modal.open || !message || ['done', 'cancelled', 'wrongCode', 'codeFormat'].includes(message));
    el('notice').textContent = offline ? t('offline') : message ? t(message) : '';

    el('guest').hidden = !!user || !!fresh;
    el('member').hidden = !member;
    input('auto').checked = !!state?.automatic;
    el('logout').hidden = !member;

    const emailState = user && details?.userId === user.userId ? details.emailState : undefined;
    el('recovery-state').hidden = !emailState;
    el('recovery-state').setAttribute('aria-controls', 'passport-security');
    el('recovery-state').textContent = emailState ? t(emailState) : '';
    el('confirmEmail').hidden = emailState === 'none' || emailState === 'verified';
    el('correct').querySelector('summary')!.textContent = t(emailState === 'none' ? 'none' : 'correct');
    el('correct').querySelector('p')!.textContent = t(emailState === 'none' ? 'bindHint' : 'correctHint');
    el('local').hidden = !!user;
    el('id').hidden = !user;
    el('id').textContent = user ? 'ID  ' + publicPassportId(user.userId) : '';
    el('preview-label').textContent = t(user ? 'passportTitle' : 'pendingPassport');
    el('preview').classList.toggle('is-locked', !user);
    el('preview').setAttribute('aria-controls', user ? keepsake.id : modal.id);
    el('guide').textContent = t(recovering ? 'recoveryGuide' : existing ? 'loginGuide' : 'createGuide');
    el('code-hint').hidden = !existing;
    el('member-name').hidden = !user;
    el('member-name').textContent = user?.nickname ?? '';
    el('summary').hidden = !unsavedSession && !user;
    el('last').hidden = !user?.lastSyncAt;
    const queue = state?.queue;
    el('summary').textContent = !user
      ? ''
      : state?.automatic && (queue?.retry ?? 0) * 1000 > Date.now()
        ? t('retry')
        : queue?.pending.length
          ? t('pending')
          : state?.automatic
            ? t('enabled')
            : t(state && state.choices[state.owner] === 'later' ? 'profileOnly' : 'manual');
    if (unsavedSession) el('summary').textContent = t('locked');
    el('last').textContent = user?.lastSyncAt
      ? t('last') + ' · ' + new Date(user.lastSyncAt).toLocaleString(document.documentElement.lang)
      : t('never');
    el('resend').hidden = !fresh || !correctedAddress;
    el('fresh-code-box').hidden = !fresh;
    el('reveal').textContent = t(revealed ? 'mask' : 'show');
    el('reveal').setAttribute('aria-pressed', String(revealed));
    el('fresh-code').textContent = revealed ? fresh : fresh ? 'TAENG-••••-••••-••••' : '';
    section.setAttribute('aria-busy', String(busy));
    el('status').classList.toggle(
      'pass-error',
      !!message && ['error', 'wrongCode', 'codeFormat', 'copyError', 'saveError', 'displayError', 'cardFailed', 'locked'].includes(message),
    );
    el('status').textContent = message ? t(message) : '';
    el('status').hidden = !message || ['done', 'wrongCode', 'cancelled'].includes(message);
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
      .querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button:not(.settings-toast button)')
      .forEach((node) => (node.disabled = busy || !state));
    input('picker-toggle').disabled = input('account-toggle').disabled = busy;
    input('member-name').disabled = input('picker-toggle').disabled = busy || offline || !user;
    portraits.render(busy || offline || !user, user?.portrait ?? '');
    const mini = el('mini-photo') as HTMLImageElement;
    if (mini.src !== portraits.portrait.src) mini.src = portraits.portrait.src;
    input('png').disabled = busy || !user;
    if (keepsake.open && previewOwner !== user?.userId) keepsake.close();
    for (const id of ['email', 'correct-email', 'confirmEmail-email', 'recover-email']) {
      const field = input(id);
      const typo = /@163\.cin$/i.test(field.value.trim());
      field.setCustomValidity(typo ? t('emailTypo') : '');
      if (typo && !field.closest('[hidden],details:not([open])')) {
        el('status').textContent = t('emailTypo');
        el('status').hidden = false;
      }
    }
    input('email').disabled ||= existing || recovering;
    input('create').disabled = input('login').disabled =
      busy || !state;
    input('create').disabled ||= recovering || existing || !input('email').validity.valid;
    input('login').disabled ||= !input('redeem-code').value.trim();
    input('redeem-code').setAttribute('aria-invalid', String(message === 'wrongCode' || message === 'codeFormat'));
    input('recover-send').disabled = busy || !state ||
      !input('recover-email').validity.valid || !input('recover-email').value.trim();
    input('recover-submit').disabled = busy || !state ||
      !input('recover-email').validity.valid || !input('recover-email').value.trim() ||
      !input('recover-code').validity.valid || !input('recover-code').value.trim();
    for (const id of emailForms) {
      const send = input(id + '-send');
      send.disabled = busy || !member || !verify.value.trim() || !input(id + '-email').validity.valid;
      input(id + '-submit').disabled = send.disabled || !input(id + '-code').validity.valid;
    }
    el('recover-notice').hidden = !recoverNotice;
    el('recover-notice').textContent = recoverNotice ? t(recoverNotice) : '';
    for (const action of ['rotate', 'logoutAll', 'devices', 'export', 'save-current'])
      input(action).disabled ||= !verify.value.trim();
    for (const button of el('list').querySelectorAll('button')) button.disabled ||= !verify.value.trim();
    input('edit-name').disabled = busy || offline;
    el('edit').querySelector('button')!.disabled = busy || offline;
    input('destroy').disabled = busy || !verify.value.trim() || confirm.value !== 'DELETE';
  }

  const successKeys = new Set<CloudKey>(['copied', 'saved', 'displaySaved', 'download', 'emailConfirmed',
    'emailCodeSent', 'cardAccepted', 'recoverDone', 'synced', 'signedIn', 'signedOut']);
  function reportResult(key: CloudKey | undefined) {
    // Keep validation and unsaved credentials visible until the user acts.
    if (!key || ['done', 'cancelled', 'saving', 'codeFormat', 'locked'].includes(key)) return;
    notifySettings(t(key), successKeys.has(key) ? 'success' : key === 'pending' ? 'info' : 'error');
    if (key !== 'wrongCode') message = undefined;
  }

  async function run(work: () => Promise<void>, success?: CloudKey) {
    if (busy) return;
    busy = true;
    message = undefined;
    render();
    try {
      await work();
      message ??= success ?? 'done';
    } catch (error) {
      const status = (error as { status?: number })?.status;
      message =
        existing && !state?.passport && status === 401 ? 'wrongCode'
          : error instanceof Error && error.message === 'Email already registered' ? 'emailTaken'
          : status === 422 || (status === 401 && !state?.passport && error instanceof Error && error.message === 'Invalid or expired code') ? 'otpFailed' : error === 'Cancelled'
          ? 'cancelled'
          : fresh && !state?.passport
            ? 'locked'
            : status === 429 || error === 'HTTP 429' || error === 'Daily budget'
              ? 'rateLimit'
              : state?.passport && (status === 401 || error === 'HTTP 401')
                ? 'expired'
                : error === 'HTTP 0'
                  ? 'offline'
                  : 'error';
    } finally {
      busy = false;
      reportResult(message);
      render();
    }
  }
  function reset() {
    details = undefined;
    revealed = false;
    unsavedSession = false;
    correctedAddress = fresh = issuedSerial = issuedName = verify.value = confirm.value = '';
    devices = [];
    el('confirm-box').hidden = true;
    clearEmailForms();
    (el('security') as HTMLDetailsElement).open = false;
    management.open = false;
  }
  async function manage(action: string, target?: string, otp?: string) {
    const result = await managePassport(action, verify.value, target, otp);
    const data = result.data;
    if (data.devices && management.open) devices = data.devices;
    if (action === 'export') await savePassportFile('json', JSON.stringify(data, null, 2));
    if (action === 'revoke') devices = devices.filter((device) => device.id !== target);
    if (data.signedOut) {
      reset();
      state = await clearSyncSession();
      modal.close();
      offline = false;
      changed();
    }
    if (data.passportCode && data.accessToken && data.refreshToken) {
      await persistIssued(data.passportCode, {
        ...result.state.passport!,
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
      });
      if (!unsavedSession) {
        message ??= 'recoverDone';
        void loadDetails();
      }
    }
  }

  confirm.oninput = verify.oninput = render;
  input('redeem-code').oninput = () => {
    message = undefined;
    render();
  };
  function clearManagement() {
    verify.value = confirm.value = '';
    devices = [];
    el('confirm-box').hidden = true;
  }
  const security = el('security') as HTMLDetailsElement;
  security.ontoggle = () => {
    if (!security.open) {
      clearManagement();
      clearEmailForms();
      management.open = false;
      render();
    }
  };
  management.ontoggle = () => {
    if (!management.open) {
      devices = [];
      render();
    }
  };
  function clearPrivateInputs() {
    input('email').value = input('redeem-code').value = input('nickname').value = input('edit-name').value = '';
    input('recover-email').value = input('recover-code').value = '';
    input('redeem-code').type = 'password';
    clearManagement();
    clearEmailForms();
    (el('security') as HTMLDetailsElement).open = false;
    management.open = false;
    revealed = false;
    recoverNotice = undefined;
    render();
  }
  new MutationObserver(() => {
    if (tab.getAttribute('aria-selected') === 'false') clearPrivateInputs();
  }).observe(tab, { attributes: true, attributeFilter: ['aria-selected'] });
  el('form').onsubmit = (event) => {
    event.preventDefault();
    if (recovering || input(existing ? 'login' : 'create').disabled) return;
    // Accept the same shorthand, spacing and separators as normalizePassportCode.
    if (existing && !/^(TAENG)?[A-HJ-NP-Z2-9]{12}$/.test(input('redeem-code').value.toUpperCase().replace(/[-\s]/g, ''))) {
      message = 'codeFormat';
      render();
      input('redeem-code').focus();
      return;
    }
    void run(async () => {
      if (existing) {
        state = await redeemPassport(input('redeem-code').value);
        unsavedSession = false;
        offline = false;
        changed();
        try {
          state = await identity();
        } catch {
          offline = true;
        }
        modal.close();
        await syncAfterLogin();
        message ??= 'signedIn';
        void loadDetails();
        input('redeem-code').value = '';
        return;
      }
      const address = input('email').value.trim();
      const result = await createPassport(input('nickname').value.trim() || t('nicknameHint'), address);
      input('email').value = '';
      input('nickname').value = '';
      await persistIssued(result.passportCode, result.session);
      details = { userId: result.session.userId, createdAt: result.createdAt,
        emailState: result.emailState ?? (address ? 'unverified' : 'none') };
      if (address && !result.cardSent && !unsavedSession) message ??= 'cardFailed';
    });
  };
  el('sync-now').onclick = () => {
    void run(sync, 'synced');
  };
  el('logout').onclick = () =>
    run(async () => {
      state = await clearSyncSession();
      modal.close();
      offline = false;
      changed();
      reset();
    }, 'signedOut');
  el('reveal').onclick = () => {
    revealed = !revealed;
    message = undefined;
    render();
  };
  el('resend').onclick = () =>
    run(async () => {
      if (!fresh || !correctedAddress) return;
      const { data } = await managePassport('resendCard', fresh, correctedAddress);
      message = data.cardSent ? 'cardAccepted' : 'cardFailed';
      if (data.cardSent) correctedAddress = '';
    });
  el('copy-code').onclick = () =>
    run(async () => {
      try {
        await navigator.clipboard.writeText(fresh);
        message = 'copied';
      } catch {
        message = 'copyError';
      }
    });
  function displayOptions() {
    const user = unsavedSession ? undefined : state?.passport;
    if (!fresh && !user) throw new Error('Passport required');
    return {
      kind: 'display' as const, portrait: portraits.portrait,
      nickname: fresh ? issuedName : user?.nickname ?? t('nicknameHint'),
      serial: fresh ? issuedSerial : publicPassportId(user!.userId),
      createdAt: details && details.userId === user?.userId ? details.createdAt : undefined,
      badges: highlights && highlights.owner === state?.owner ? highlights.ids : [],
    };
  }
  let detach: (() => void) | undefined;
  keepsake.onclose = () => {
    detach?.();
    detach = undefined;
    el('canvas').replaceChildren();
  };
  const dismissCard = bindCardDismiss(keepsake, () => busy);
  keepsake.onclick = event => {
    if (event.target === keepsake) dismissCard();
  };
  el('dismiss').onclick = dismissCard;
  el('preview').onclick = () => {
    if (!state?.passport || unsavedSession) {
      el('existing').click();
      return;
    }
    void run(openPassport);
  };
  async function openPassport() {
    previewOwner = state?.passport?.userId;
    const canvas = await renderPassportCardCanvas(displayOptions());
    if (previewOwner !== state?.passport?.userId) return;
    el('canvas').replaceChildren(canvas);
    el('caption').textContent = t('displayLabel');
    keepsake.showModal();
    animateCard(el('canvas'));
    requestAnimationFrame(() => {
      if (keepsake.open) el('dismiss').focus({ preventScroll: true });
    });
    detach = attachFoil(canvas);
    if (previewOwner && !details) void loadDetails().then(async () => {
      if (!keepsake.open || !details || !canvas.isConnected) return;
      const replacement = await renderPassportCardCanvas(displayOptions());
      if (canvas.isConnected && keepsake.open && previewOwner === state?.passport?.userId) {
        detach?.();
        canvas.replaceWith(replacement);
        detach = attachFoil(replacement);
      }
    }).catch(() => { /* Keep the offline version. */ });
  }
  el('png').onclick = () => run(async () => {
    await saveCard('display');
  });
  async function saveCard(kind: 'display' | 'private', code = '') {
    const user = state?.passport;
    if ((!fresh && !user) || (kind === 'private' && !code)) return;
    message = 'saving';
    revealed = false;
    render();
    const nickname = fresh ? issuedName : user!.nickname;
    const portrait = portraits.portrait;
    try {
      const canvas = await renderPassportCardCanvas(kind === 'display'
        ? displayOptions()
        : { kind, nickname, portrait, passportCode: code });
      await savePassportFile('png', canvas.toDataURL().split(',')[1], kind === 'display');
      message = !isTauriRuntime ? 'download' : kind === 'display' ? 'displaySaved' : 'saved';
    } catch (error) {
      message = error === 'Cancelled' ? 'cancelled' : kind === 'display' ? 'displayError' : 'saveError';
    }
  }
  el('display').onclick = el('display-fresh').onclick = () => run(() => saveCard('display'));
  el('save-card').onclick = () => run(() => saveCard('private', fresh));
  el('save-current').onclick = () =>
    run(async () => {
      // Reuse the authenticated read-only check. No stored code or server export.
      const code = verify.value.trim();
      verify.value = '';
      if (!state?.passport || !code || fresh) return;
      const { state: checked } = await managePassport('devices', code);
      if (checked.passport?.userId !== state.passport.userId) throw Error('Account changed');
      await saveCard('private', code.toUpperCase().replace(/[-\s]/g, '').slice(-12)
        .replace(/(.{4})(.{4})(.{4})/, 'TAENG-$1-$2-$3'));
    });
  el('hide').onclick = () => {
    correctedAddress = fresh = issuedSerial = issuedName = '';
    revealed = false;
    message = undefined;
    if (unsavedSession) {
      selectMode(true);
      input('redeem-code').focus();
    } else {
      render();
      modal.close();
    }
  };
  for (const action of ['rotate', 'devices', 'logoutAll', 'export']) {
    el(action).onclick = () => run(() => manage(action));
  }
  el('delete').onclick = () => {
    el('confirm-box').hidden = false;
    if (!verify.value.trim()) verify.focus();
    else confirm.focus();
  };
  el('cancel').onclick = () => {
    confirm.value = '';
    el('confirm-box').hidden = true;
    render();
  };
  el('destroy').onclick = () => run(() => manage('delete', confirm.value));
  input('auto').onchange = () => {
    const enabled = input('auto').checked;
    void run(async () => {
      state = await setSyncPreferences({ owner: state!.owner, choice: enabled ? 'auto' : 'once' });
      if (enabled) await sync();
    });
  };
  async function reload() {
    try {
      state = await getSyncState();
    } catch {
      message = 'error';
    }
    render();
  }
  async function refresh() {
    if (busy || refreshing || !state?.passport || document.hidden || section.closest('[hidden]')) return;
    if (import.meta.env.DEV && !state.apiBase.startsWith('http://127.0.0.1:')) return;
    const previous = state;
    const wasOffline = offline;
    refreshing = true;
    try {
      const next = await identity();
      if (!busy && state?.owner === next.owner) {
        state = next;
        offline = false;
      }
    } catch (e) {
      if (!busy && state?.passport) {
        if ((e as { status?: number }).status === 401) {
          if (fresh && !unsavedSession) reset();
          message = 'expired';
          render();
        } else offline = true;
      }
    } finally {
      refreshing = false;
      if (
        !busy &&
        (wasOffline !== offline ||
          previous.passport?.nickname !== state?.passport?.nickname ||
          previous.passport?.portrait !== state?.passport?.portrait)
      )
        render();
    }
  }
  window.setInterval(refresh, 4000);
  window.addEventListener('online', refresh);
  window.addEventListener('focus', refresh);
  window.addEventListener('offline', () => {
    if (state?.passport) {
      offline = true;
      render();
    }
  });
  section.hidden = false;
  render();
  void reload().then(async () => {
    await refresh();
    void loadDetails();
  });
  if (isTauriRuntime)
    void listen('cloud-changed', () => {
      if (!busy) void reload();
      changed();
    });
  return { render, navigate };
}
