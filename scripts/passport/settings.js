import {
  real,
  ready,
  member,
  request,
  opt,
  option,
  disconnected,
  offline,
  notice,
  now,
  pendingDays,
  watch,
} from './client';
import { isTauriRuntime } from '../../src/platform/bridge';
import { t } from './copy';
import './style.css';
const images = Object.values(
  import.meta.glob('../../src/sync/portraits/*.webp', { eager: true, query: '?url', import: 'default' }),
);
const avatar = (id) => images.find((s) => s.includes('/' + id + '.webp')) ?? images[1];
const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;');
const el = (id) => document.getElementById(id);
const button = (action, label = t(action), primary = false) =>
  `<button type="button" data-act="${action}" class="${primary ? 'main' : ''}">${label}</button>`;
const input = (key, type = 'text', label = t(key)) =>
  `<label>${label}<input name="${key}" type="${type}" required maxlength="${key === 'name' ? 24 : 254}" autocomplete="off"></label>`;
const field = (key, kind) =>
  input(key) +
  '<div class="line">' +
  button('send-' + kind, t('send')) +
  (real ? '' : button('inbox')) +
  '</div>';
const card = (p) =>
  `<div class="keepsake"><img alt="" src="${avatar(p.avatar)}"><div><small>TAENGGEU · ${t('card')}</small><strong>${esc(p.name)}</strong><small>#${esc(p.id)} · ${p.issued}</small></div></div>`;
const timeline = [1, 3, 7, 30];
export function bindPassportSettings() {
  const host = el('passport-section');
  host.hidden = false;
  host.classList.add('lab');
  const dialog = document.createElement('dialog');
  dialog.className = 'lab';
  dialog.setAttribute('aria-labelledby', 'lab-title');
  document.body.append(dialog);
  const achievements = el('my-achievements');
  const gifts = document.createElement('div');
  gifts.className = 'lab';
  achievements.before(gifts);
  let returnTo,
    fresh = [],
    busy = false,
    mode = '',
    secret = '',
    lost = false,
    portrait = 'classic-fresh-taenggeu',
    previous = '';
  const message = () => dialog.querySelector('output');
  function render() {
    const p = member();
    const lang = document.documentElement.lang;
    const sign = JSON.stringify([
      p,
      lang,
      option('pin'),
      option('stats'),
      option('prefs'),
      disconnected(),
      pendingDays(),
      ready(),
      Math.floor(now() / 60000),
    ]);
    if (sign === previous) return;
    previous = sign;
    document.body.classList.toggle('lab-guest', !p);
    const check = (k) =>
      `<label><input type="checkbox" data-pref="${k}" ${option(k) ? 'checked' : ''}> ${t(k)}</label>`;
    const expanded = host.querySelector('details')?.open;
    host.innerHTML = `<article><small>✦ &nbsp; ${t('title')} · DEV</small>${p ? card(p) : `<div class="keepsake"><img src="${avatar(portrait)}" alt=""><div><strong>${t('guest')}</strong>${t(real ? 'real' : 'local')}</div></div>`}
 <div class="line">${p ? button('change') + button('recover') + button('logout') : button('join', t('join'), true) + button('login') + button('recover')}</div>
 ${
   p
     ? `<small>${esc(p.email)} · ${esc(p.zone)}</small>${p.pending ? `<div>${t('waiting')} · ${esc(p.pending.email)} · ${new Date(p.pending.at).toLocaleString(lang)} ${button('cancel')}</div>` : ''}
 <div class="line">${check('stats')}${check('prefs')}</div>`
     : ''
 }</article>
 ${
   real
     ? ''
     : `<details ${expanded || disconnected() ? 'open' : ''}><summary>DEV · ${t(disconnected() ? 'offline' : 'online')} · ${new Date(now()).toLocaleString(lang)} ${pendingDays() ? '(+' + pendingDays() + ')' : ''}</summary>
 <div class="line">${button('inbox')}${button('offline', t(offline() ? 'online' : 'offline'))}${button('visit')}${button('1', '+1h')}${button('24', '+24h')}${button('48', '+48h')}</div></details>`
 }`;
    gifts.innerHTML = p
      ? `<article><b>${t('day')} · ${p.dates.length}</b><div class="stamps">${timeline.map((n) => `<span class="${p.unlocks.includes(n) ? 'lit' : ''}">${p.unlocks.includes(n) ? '✓' : '○'} ${n} · ${t(n)}</span>`).join('')}</div>
 <div class="line"><span>✦ ${t('pin')}</span>${button('pin', t(option('pin') ? 'remove' : 'wear'), true)}${p.unlocks
   .filter((n) => n > 1)
   .map((n) => button('play-' + n, '▷ ' + t(n)))
   .join('')}</div></article>`
      : button('login', '🔒 ' + t('unlock') + ' · ' + t('album'));
    if (!isTauriRuntime) el('usage-preview').textContent = t('privacy');
    el('usage-help').textContent = t('privacy');
    el('usage-clear-question').textContent = t('clear') + ' · ' + (p?.name ?? t('guest'));
    if (!p && ['issued', 'change', 'newGifts'].includes(mode) && dialog.open) {
      secret = '';
      dialog.close();
      dialog.replaceChildren();
    }
    if (p && !dialog.open) showNotice();
  }
  function showNotice() {
    fresh = notice();
    if (fresh.length) open('newGifts');
  }
  function finish() {
    secret = '';
    dialog.close();
    dialog.replaceChildren();
    if (member() && returnTo) {
      const target = returnTo;
      returnTo = null;
      target.scrollIntoView({ block: 'center' });
      target.focus({ preventScroll: true });
    } else if (!member()) returnTo = null;
    if (member()) showNotice();
  }
  function open(next, email = '') {
    mode = next;
    const change = mode === 'change',
      join = mode === 'join',
      issue = mode === 'issued';
    const p = member();
    let body = '';
    if (issue) body = card(p) + `<p>${t('save')}</p><code>•••• •••• ••••</code>${button('reveal')}`;
    else if (mode === 'newGifts')
      body = `<div class="award">✦</div>` + fresh.map((n) => `<strong>✓ ${t(n)}</strong>`).join('');
    else if (mode !== 'inbox') {
      body =
        mode === 'login'
          ? input('code', 'password')
          : input('email', 'email', t(change ? 'new' : 'email')) + field('otp', change ? 'new' : mode);
      if (join)
        body +=
          input('name') +
          `<div class="portraits">${images.map((url) => `<button type="button" aria-label="${url.split('/').pop().split('.')[0]}" data-photo="${url.split('/').pop().split('.')[0]}" aria-pressed="${url.includes('/' + portrait + '.')}"><img src="${url}" alt=""></button>`).join('')}</div>`;
      if (change)
        body += `<label><input type="checkbox" name="lost" ${lost ? 'checked' : ''}> ${t('lost')}</label><div id="lab-proof">${lost ? input('code', 'password') : field('old', 'old')}</div>`;
      if (mode === 'recover') body += `<small>${t('warning')}</small>`;
      body += `<button class="main">${t(mode)}</button>${mode === 'login' ? '<div class="line">' + button('join') + button('recover') + '</div>' : ''}`;
    }
    dialog.innerHTML = `<div class="line"><b id="lab-title">${t(issue ? 'title' : mode)}</b>${button('close', t(issue || mode === 'newGifts' ? 'done' : 'close'))}</div><form>${body}</form><output role="status"></output><div id="lab-mail"></div>`;
    if (real && ['join', 'change', 'recover'].includes(mode)) {
      const info = document.createElement('small');
      info.id = 'mail-state';
      info.textContent = t(ready() ? 'real' : 'unconfigured');
      dialog.querySelector('form').prepend(info);
    }
    if (dialog.querySelector('[name=email]')) dialog.querySelector('[name=email]').value = email;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  async function act(action, source) {
    if (busy) return;
    busy = true;
    try {
      if (message()) message().textContent = '';
      const form = dialog.querySelector('form');
      const values = form ? Object.fromEntries(new FormData(form)) : {};
      if (action === 'close') return finish();
      if (action === 'reveal') {
        const code = dialog.querySelector('code');
        const hidden = code.textContent !== secret;
        code.textContent = hidden ? secret : '•••• •••• ••••';
        source.textContent = t(hidden ? 'hide' : 'reveal');
        return;
      }
      if (action === 'inbox') {
        if (!dialog.open) open('inbox');
        const { mail } = await request('mail');
        el('lab-mail').innerHTML =
          mail
            .map(
              (m) =>
                `<article><small>${esc(m.to)} · ${t(m.kind)}</small>${m.otp ? `<b>${m.otp}</b>` : m.card ? card(m.card) + button('recover', t('recover')) : esc(m.email) + ' ' + (m.at ? new Date(m.at).toLocaleString() : '')}</article>`,
            )
            .join('') || t('empty');
        el('lab-mail').firstElementChild?.scrollIntoView({ block: 'nearest' });
      } else if (action.startsWith('send-')) {
        await request('send', { kind: action.slice(5), email: values.email });
        message().textContent = t(real ? 'accepted' : 'sent');
        message().scrollIntoView({ block: 'nearest' });
      } else if (action === 'submit') {
        const res = await request(mode, {
          ...values,
          avatar: portrait,
          zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        if (res.code) {
          secret = res.code;
          open('issued');
          if (res.notificationFailed) message().textContent = t('notificationFailed');
        } else {
          finish();
          if (res.notificationFailed) {
            const out = document.createElement('output');
            out.textContent = t('notificationFailed');
            host.prepend(out);
          }
        }
      } else if (['join', 'login', 'recover', 'change'].includes(action)) {
        lost = false;
        open(
          action,
          source?.closest('#lab-mail article')?.querySelector('small').textContent.split(' · ')[0] ??
            (action === 'recover' ? member()?.email : '') ??
            '',
        );
      } else if (action === 'pin') {
        opt('pin', !option('pin'));
        window.dispatchEvent(new Event('passport-render'));
      } else if (action.startsWith('play-')) opt('play', [Number(action.slice(5)), Date.now()]);
      else if (Number(action)) await request('clock', { hours: Number(action) });
      else await request(action);
    } catch (e) {
      const text = t({ email: 'wrongEmail', otp: 'wrongOtp' }[e.message] ?? e.message);
      if (message()) message().textContent = text;
      else {
        const out = document.createElement('output');
        out.textContent = text;
        host.prepend(out);
      }
    } finally {
      busy = false;
    }
  }
  for (const root of [host, dialog, gifts])
    root.onclick = (e) => {
      const b = e.target.closest('button');
      if (real && b?.dataset.act?.startsWith('send-') && !e.isTrusted) return;
      if (b?.dataset.photo) {
        portrait = b.dataset.photo;
        dialog
          .querySelectorAll('[data-photo]')
          .forEach((node) => node.setAttribute('aria-pressed', String(node === b)));
      } else if (b?.dataset.act) void act(b.dataset.act, b);
    };
  dialog.onsubmit = (e) => {
    e.preventDefault();
    void act('submit');
  };
  dialog.oncancel = (e) => {
    e.preventDefault();
    if (!busy) finish();
  };
  dialog.onchange = (e) => {
    if (e.target.name === 'lost') {
      lost = e.target.checked;
      el('lab-proof').innerHTML = lost ? input('code', 'password') : field('old', 'old');
    }
  };
  host.onchange = (e) => {
    const k = e.target.dataset.pref;
    if (!k) return;
    opt(k, e.target.checked);
    if (k === 'prefs') opt('lastPrefs', null);
    void act('visit');
  };
  function lock(target) {
    if (member() || dialog.open) return;
    returnTo = target;
    open('login');
  }
  const restricted =
    '#quick-skins,#wear-parts,#focus-settings,#music-experimental-section,#my-achievements,#backup-section,#skin-directory-details,#cursor-options,#cursor-advanced-controls,#layout-controls,#posture,.settings-camera-row,#feedback-controls,#system-advanced-controls,#soundProfile,#keyboardVolume,#interactionVolume';
  for (const event of ['pointerdown', 'click', 'keydown', 'beforeinput'])
    document.addEventListener(
      event,
      (e) => {
        if (member() || dialog.open || e.key === 'Tab' || e.target.closest('#cursor-preview-section')) return;
        const target = e.target;
        if (target.closest(restricted) && target.closest('button,input,select,label,summary,[role=switch]')) {
          e.preventDefault();
          e.stopImmediatePropagation();
          lock(target);
        }
      },
      true,
    );
  for (const page of ['appearance', 'cursor']) {
    const banner = document.createElement('div');
    banner.className = 'lab lab-preview';
    banner.innerHTML = button('login', '🔒 ' + t('unlock'));
    banner.onclick = () => lock(banner);
    el('panel-' + page).prepend(banner);
  }
  window.addEventListener('passport-render', render);
  if (real) {
    const update = () => {
      const hint = el('mail-state');
      if (hint) hint.textContent = t(ready() ? 'real' : 'unconfigured');
    };
    window.addEventListener('passport-render', update);
    if (!member())
      setTimeout(() => {
        if (!dialog.open && !member()) {
          el('tab-myTaenggeu').click();
          open(location.hash === '#lab-recover' ? 'recover' : 'join');
        }
      }, 500);
  }
  watch();
  return {
    render() {
      render();
      document
        .querySelectorAll('.lab-preview button')
        .forEach((b) => (b.textContent = '🔒 ' + t('preview') + ' · ' + t('unlock')));
    },
    navigate(dest) {
      if (real && dest === 'lab-recover') {
        el('tab-myTaenggeu').click();
        open('recover');
        return true;
      }
      if (!dest.startsWith('lab-') && (!['music', 'focus'].includes(dest) || member())) return false;
      const key = dest.replace(/^lab-/, '');
      const tab =
        { focus: 'interaction', music: 'interaction', cursor: 'cursor', appearance: 'appearance' }[key] ??
        'myTaenggeu';
      el('tab-' + tab).click();
      const target = el(
        { focus: 'focus-settings', music: 'music-experimental-section' }[key] ?? 'panel-' + tab,
      );
      if (['join', 'focus', 'music'].includes(key) && !member()) {
        returnTo = target;
        open(key === 'join' ? 'join' : 'login');
      } else lock(target);
      return true;
    },
  };
}
