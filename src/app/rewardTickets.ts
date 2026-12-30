import { presetAppearance } from '../platform/bridge';
import { previewRewards } from '../platform/rewardPreview';
import { animateCard, bindCardDismiss, notifySettings } from './settingsFeedback';
import {getSyncState,setSyncPreferences} from '../sync/client';
import './rewardTickets.css';
import { badgeIcon, badgeView, badgeIds, specialBadge } from './badges';
import { createStage } from '../engine/createStage';
import type { TaenggeuStage } from '../engine/stage';
import type { AppSettings } from '../state/types';
import { BUILTIN_PRESETS, type BuiltinPreset } from '../workshop/catalog';
import rewards from '../workshop/rewards.json';
import { highlights, type Achievement, type Snapshot } from './rewardState';

const portraits = import.meta.glob<string>('../sync/portraits/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});
const catalog: Record<string, string> = rewards;
const parts = (id: string) => Object.keys(catalog).filter((key) => catalog[key] === id);
const outfit = (id: string) => BUILTIN_PRESETS.find((p) => catalog[p.presetId] === id);
const portrait = (p: BuiltinPreset) => portraits['../sync/portraits/' + p.presetId + '.webp'];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
function button(text: string, action: () => void, primary = false) {
  const b = el('button', text);
  b.type = 'button';
  if (primary) b.value = 'proceed';
  b.onclick = action;
  return b;
}

export function bindTickets(
  list: HTMLElement,
  t: (key: string) => string,
  settings: () => AppSettings,
  wear: (preset: BuiltinPreset) => Promise<void>,
) {
  const filters = el('div', '', 'ticket-line ticket-filters');
  list.before(filters);
  const dialog = el('dialog', '', 'settings-update-dialog ticket-dialog');
  const title = el('h3');
  title.id = 'ticket-title';
  title.tabIndex = -1;
  title.autofocus = true;
  dialog.setAttribute('aria-labelledby', title.id);
  const host = el('div', '', 'ticket-model');

  list.classList.add('album-grid');
  const previewButtons = el('div', '', 'ticket-line');
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('albumPreview')) {
    filters.after(previewButtons);
    previewButtons.classList.add('ticket-filters');
    for (const ids of [['keyboard-1000'], ['album-weekend'], ['keyboard-1000', 'album-weekend']]) {
      previewButtons.append(
        button('DEV ✦ ' + (ids.length === 1 ? t('achievement.' + ids[0]) : '× 2'), () => {
          localStorage.setItem('taenggeu.albumPreview', JSON.stringify({ ids, at: Date.now() }));
        }),
      );
    }
  }
  document.body.append(dialog);
  let data: Snapshot = { achievements: [], collection: {} };
  let filter = 'ticketAll';
  let signature = '';
  let busy = false;
  const pinKey = 'taenggeu.albumPins';
  let pins: string[] = [];
  try {
    const stored = JSON.parse(localStorage.getItem(pinKey) ?? '[]');
    if (Array.isArray(stored))
      pins = badgeIds
        .filter((id) => stored.includes(id))
        .sort((a, b) => stored.indexOf(a) - stored.indexOf(b))
        .slice(0, 3);
  } catch {
    /* ignore stale preferences */
  }
  let owner='',signedIn=false;
  async function loadPins(){
    const state=await getSyncState();
    if(!state.owner && pins.length && !state.pins.length) {
      await setSyncPreferences({owner:'',pins});
      localStorage.removeItem(pinKey);
    } else pins=state.pins;
    signedIn=!!state.passport;
    owner=state.owner;
    draw();
  }
  window.addEventListener('taenggeu:account-change',()=>void loadPins().catch(()=>{}));
  void loadPins().catch(()=>{});
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let stage: TaenggeuStage | undefined;
  let generation = 0;
  const syncPause = () => stage?.setPaused(document.hidden || reduced.matches);
  document.addEventListener('visibilitychange', syncPause);
  reduced.addEventListener('change', syncPause);
  // WebKit pointer clicks can leave focus on body. Only restore it manually
  // for a keyboard dismissal, otherwise the card gets a spurious focus ring.
  let keyboardDismissal = false;
  dialog.onpointerdown = () => { keyboardDismissal = false; };
  const dismissCard = bindCardDismiss(dialog, () => busy);
  // A queued close event can arrive after the next keyboard-opened card.
  dialog.onclose = () => {
    if (dialog.open) return;
    dispose();
    if (keyboardDismissal && document.activeElement === document.body)
      list
        .querySelector<HTMLButtonElement>('[data-ticket="' + lastCard + '"]')
        ?.focus({ preventScroll: true });
  };
  let lastCard = 0;
  let visible: Achievement[] = [];
  function turn(step: number) {
    if (busy || visible.length < 2) return;
    const i = visible.findIndex(a => badgeIds.indexOf(a.id) + 1 === lastCard);
    if (i >= 0) show(visible[(i + step + visible.length) % visible.length], false, step);
  }
  dialog.onkeydown = event => {
    keyboardDismissal = true;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      turn(event.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  dialog.onclick = event => {
    if (event.target !== dialog || busy) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) dismissCard();
  };
  function dispose() {
    generation++;
    stage?.dispose();
    stage = undefined;
    host.replaceChildren();
  }
  async function preview(p: BuiltinPreset) {
    dispose();
    const token = generation;
    const image = badgeIcon(portrait(p));
    host.append(image);
    try {
      const instance = await createStage(host, { orbit: true, soundPreferences: false });
      if (generation !== token) return instance.dispose();
      stage = instance;
      const config = {
        ...settings(),
        ...presetAppearance(settings(), p),
        scale: 1,
        petScale: 1.4,
        keyboardScale: 1.18,
        mouseScale: 1.18,
        mouseGap: 1,
        opacity: 1,
      };
      await instance.applySettings(config);
      if (generation !== token) return;
      instance.applyTints(config);
      instance.resize();
      image.remove();
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (generation === token) syncPause();
        }),
      );
    } catch {
      if (generation !== token) return;
      dispose();
      host.append(image, el('small', t('ticketFallback')));
    }
  }
  const albums: Record<string, string> = {
    'album-weekend': 'Weekend',
    'album-unspecial': 'UNSPECIAL',
    'album-letter-to-myself': 'Letter To Myself',
  };
  function progress(a: Achievement) {
    const divisor = a.id.startsWith('together-') ? 60 : 1;
    const format = new Intl.NumberFormat(document.documentElement.lang);
    const text = format.format(Math.floor(a.current / divisor)) + ' / ' + format.format(a.target / divisor);
    return divisor === 60 ? t('myAchievementMinutes').replace('{progress}', text) : text;
  }
  function scene(a: Achievement) {
    const badge = badgeView(a.id, !!a.unlockedOn);
    const frame = el('span', '', 'album-scene');
    const lockedSkin = !a.unlockedOn && !badge.secret && outfit(a.id);
    frame.classList.toggle('skin-silhouette', !!lockedSkin);
    frame.append(badgeIcon(lockedSkin ? portrait(lockedSkin) : badge.secret ? badge.src : badgeView(a.id, true).src));
    if (!a.unlockedOn && !badge.secret) frame.append(badgeIcon(badge.src));
    return frame;
  }
  function show(a: Achievement, tryOn = false, direction = 0) {
    dispose();
    const earned = !!a.unlockedOn;
    const badge = badgeView(a.id, earned);
    const p = badge.secret ? undefined : outfit(a.id);
    const canWear = (previewRewards || signedIn || (import.meta.env.DEV && new URLSearchParams(location.search).has("rewardDemo"))) && earned && p && parts(a.id).every((k) => Object.hasOwn(data.collection, k));
    const n = badgeIds.indexOf(a.id);
    lastCard = n + 1;
    title.textContent = badge.secret ? '???' : t(badge.label);
    const actions = el('div', '', 'ticket-line');
    dialog.classList.toggle('unlit', !earned);
    dialog.style.setProperty('--h', String(badge.secret ? 268 : (tones[n] ?? 36)));
    const close = button('×', dismissCard);
    close.setAttribute('aria-label', t('ticketClose'));
    const top = el('div', '', 'ticket-top');
    top.append(el('small', '№ ' + String(n + 1).padStart(2, '0'), 'ticket-number'),
      el('strong', t(state(a))), close);
    const art = el('div', '', 'ticket-art');
    const prev = button('‹', () => turn(-1));
    const next = button('›', () => turn(1));
    prev.setAttribute('aria-label', t('prevTicket'));
    next.setAttribute('aria-label', t('nextTicket'));
    prev.hidden = next.hidden = visible.length < 2;
    art.append(prev, tryOn && canWear ? host : scene(a), next);
    dialog.replaceChildren(top, art, title);
    if (!earned && !badge.secret) {
      const bar = el('progress');
      bar.max = a.target;
      bar.value = a.current;
      bar.setAttribute('aria-label', progress(a));
      dialog.append(bar);
    }
    if (badge.secret) dialog.append(el('p', t('hint.' + a.id)));
    else {
      const condition = albums[a.id]
        ? t('albumListen').replace('{album}', albums[a.id])
        : a.id === 'first-day'
          ? t('albumDay')
          : a.id === 'focus-ten'
            ? t('albumFocus')
            : t(badge.label);
      dialog.append(
        el('p', t('memory.' + a.id)),
        el(
          'small',
          condition +
            ' · ' +
            (earned ? t('myAchievementUnlocked').replace('{date}', a.unlockedOn!) : progress(a)),
        ),
      );
      if (p && earned) {
        const reward = el('div', '', 'album-reward');
        reward.append(badgeIcon(portrait(p)), el('strong', t(p.presetId)));
        dialog.append(
          reward,
          el(
            'p',
            canWear
              ? parts(a.id)
                  .map((k) => t('part.' + k))
                  .join(' · ')
              : t('albumAuto'),
          ),
        );
      }
    }

    if (!previewRewards && earned && (signedIn || new URLSearchParams(location.search).has("rewardDemo"))) {
      const pinned = pins.includes(a.id);
      const pin = button(t(pinned ? 'albumUnpin' : 'albumPin'), () => {
        if (!pinned && pins.length >= 3) {
          notifySettings(t('albumLimit'));
          return;
        }
        pins = pinned ? pins.filter((id) => id !== a.id) : [...pins, a.id];
        void setSyncPreferences({owner,pins}).catch(async () => {
          await loadPins().catch(() => {});
          notifySettings(t('saveError'), 'error');
        });
        draw();
        show(a);
      });
      actions.append(pin);
    }
    if (canWear && p) {
      if (tryOn) {
        dialog.append(el('small', t('ticketReplace')));
        actions.append(
          button(
            t('ticketWear'),
            async () => {
              if (busy) return;
              busy = true;
              for (const b of dialog.querySelectorAll('button')) b.disabled = true;
              try {
                await wear(p);
                dialog.close();
                notifySettings(t('outfitApplied'), 'success');
              } catch {
                notifySettings(t('skinError'), 'error');
              } finally {
                busy = false;
                for (const b of dialog.querySelectorAll('button')) b.disabled = false;
              }
            },
            true,
          ),
        );
      } else actions.append(button(t('ticketTry'), () => show(a, true), true));
    }
    dialog.append(actions);
    if (!dialog.open) {
      keyboardDismissal = false;
      dialog.showModal();
      animateCard(dialog);
    } else if (direction) {
      animateCard(art, direction);
    } else if (tryOn) {
      animateCard(host);
    }
    (direction < 0 ? prev : direction > 0 ? next : title).focus({ preventScroll: true });
    dialog.scrollTop = 0;
    if (tryOn && canWear && p) void preview(p);
  }
  const tones = [36, 44, 27, 196, 159, 40, 9, 19, 219, 338, 285, 150, 174, 350];
  const state = (a: Achievement) =>
    a.unlockedOn
      ? 'ticketEarned'
      : a.current && !a.id.startsWith('album-')
        ? 'ticketProgress'
        : 'ticketLocked';
  function draw() {
    const focus =
      document.activeElement instanceof HTMLElement ? document.activeElement.dataset.ticket : undefined;
    filters.replaceChildren();
    for (const key of ['ticketAll', 'ticketEarned', 'ticketProgress', 'ticketLocked']) {
      const b = button(t(key), () => {
        const refocus = b.matches(':focus-visible');
        filter = key;
        draw();
        if (refocus) filters.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
      });
      b.setAttribute('aria-pressed', String(filter === key));
      filters.append(b);
    }
    const ordered = badgeIds.flatMap((id) => data.achievements.filter((a) => a.id === id));
    window.dispatchEvent(new CustomEvent('taenggeu:card-highlights', {
      detail: { owner, ids: highlights(ordered, signedIn ? pins : []).map(item => item.id) },
    }));
    const items = ordered.filter(a => filter === 'ticketAll' || filter === state(a));
    visible = items;
    list.replaceChildren();
    if (!items.length) list.append(el('li', t('ticketEmpty'), 'my-status'));
    for (const a of items) {
      const index = badgeIds.indexOf(a.id);
      const badge = badgeView(a.id, !!a.unlockedOn);
      const row = el('li');
      const card = button('', () => show(a));
      card.className = 'album-card' + (!a.unlockedOn ? ' unlit' : '') + (specialBadge(a.id) ? ' foil' : '');
      card.style.setProperty('--h', String(badge.secret ? 268 : (tones[index] ?? 36)));
      card.dataset.ticket = String(index + 1);
      const name = el('strong', badge.secret ? '???' : t(badge.label), 'album-name');
      card.append(
        el('small', '№ ' + String(index + 1).padStart(2, '0'), 'album-id'),
        scene(a),
        name,
      );
      if (a.unlockedOn) {
        const mark = el('span', signedIn && pins.includes(a.id) ? '★' : '✓', 'album-mark');
        mark.setAttribute('role', 'img');
        mark.setAttribute('aria-label', t('ticketEarned'));
        card.append(mark);
      } else if (badge.secret) card.append(el('small', t('hint.' + a.id)));
      else {
        const bar = el('progress');
        bar.max = a.target;
        bar.value = a.current;
        card.append(el('small', progress(a)), bar);
      }
      const p = badge.secret ? undefined : outfit(a.id);
      if (p && a.unlockedOn) {
        const reward = el('span', '', 'album-reward');
        reward.append(badgeIcon(portrait(p)), el('span', t(p.presetId)));
        card.append(reward);
      }
      if (a.unlockedOn && !p) card.append(el('small', t('ticketEarned'), 'album-earned'));
      row.append(card);
      list.append(row);
      if (focus === card.dataset.ticket) card.focus({ preventScroll: true });
    }
  }
  function flash(ids: string[]) {
    if (reduced.matches || document.hidden || dialog.open) return;
    for (const id of ids) {
      const frame = list.querySelector<HTMLElement>(
        '[data-ticket="' + (badgeIds.indexOf(id) + 1) + '"] .album-scene',
      );
      if (frame) {
        frame.classList.add('arrived');
        setTimeout(() => frame.classList.remove('arrived'), 1050);
      }
    }
  }
  function render(snapshot: Snapshot) {
    const next = JSON.stringify([snapshot.achievements, snapshot.collection, document.documentElement.lang]);
    if (signature === next) return;
    signature = next;
    const previous = data;
    data = snapshot;
    pins = pins.filter((id) => data.achievements.some((a) => a.id === id && a.unlockedOn));
    draw();
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('rewardDemo')) {
      flash(
        data.achievements
          .filter((a) => a.unlockedOn && previous.achievements.some((b) => b.id === a.id && !b.unlockedOn))
          .map((a) => a.id),
      );
    }
  }
  function open(destination: string) {
    filter = 'ticketAll';
    draw();
    const [id, action] = destination.split('/');
    const a = data.achievements.find((item) => item.id === id);
    if (a) show(a, action === 'try');
  }
  return { render, dialog, open, flash };
}
