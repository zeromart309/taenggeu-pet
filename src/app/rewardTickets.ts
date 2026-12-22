import './rewardTickets.css';
import { badgeIcon, badgeView } from './badges';
import { createStage } from '../engine/createStage';
import type { TaenggeuStage } from '../engine/stage';
import type { AppSettings } from '../state/types';
import { BUILTIN_PRESETS, type BuiltinPreset } from '../workshop/catalog';
import rewards from '../workshop/rewards.json';
import { pendingParts, type Snapshot } from './rewardState';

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

function icon(kind: 'claim' | 'try' | 'done') {
  const paths = {
    claim: 'M12 3v12m-5-5 5 5 5-5M4 15v3q0 3 3 3h10q3 0 3-3v-3',
    try: 'M9 6a3 3 0 1 1 3 3v2L3 17q-2 2 1 2h16q3 0 1-2l-9-6',
    done: 'M4 12l5 5L20 6',
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[kind]);
  svg.append(path);
  return svg;
}

export function bindTickets(
  list: HTMLElement,
  t: (key: string) => string,
  settings: () => AppSettings,
  wear: (preset: BuiltinPreset) => Promise<void>,
  claim: () => Promise<{ added: string[]; changed: boolean }>,
) {
  const filters = el('div', '', 'ticket-line ticket-filters');
  list.before(filters);
  const dialog = el('dialog', '', 'settings-update-dialog ticket-dialog');
  const title = el('h3');
  title.id = 'ticket-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const host = el('div', '', 'ticket-model');
  const content = el('div');
  content.setAttribute('aria-live', 'polite');
  const actions = el('div', '', 'ticket-line');
  const heading = el('div', '', 'ticket-heading');
  const medal = el('span', '', 'ticket-medal');
  const sparkle = el('span', '', 'ticket-sparkle');
  sparkle.setAttribute('aria-hidden', 'true');
  const artwork = el('img');
  artwork.alt = '';
  medal.append(artwork, sparkle);
  heading.append(medal, title);
  dialog.append(heading, host, content, actions);
  document.body.append(dialog);
  let data: Snapshot = { achievements: [], collection: {} };
  let filter = 'ticketAll';
  let selected = '';
  let error = '';
  let busy = false;
  let replay: string[] = [];
  let added: string[] = [];
  let revealing = false;
  let stage: TaenggeuStage | undefined;
  let generation = 0;
  let lastRender = '';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const syncPause = () => stage?.setPaused(document.hidden || reduced.matches);
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) dispose();
  });
  document.addEventListener('visibilitychange', syncPause);
  reduced.addEventListener('change', syncPause);

  // Remove the trigger after one pass so hiding/reopening the settings tab
  // or toggling reduced motion cannot restart a completed animation.
  function celebrate(target: HTMLElement, effect: 'arrived' | 'lit') {
    if (reduced.matches || document.hidden) return;
    target.classList.add(effect);
    window.setTimeout(() => target.classList.remove(effect), 900);
  }

  function dispose() {
    generation++;
    stage?.dispose();
    stage = undefined;
    host.replaceChildren();
  }
  dialog.oncancel = (event) => {
    if (busy) event.preventDefault();
  };
  dialog.onclose = () => {
    medal.classList.remove('lit');
    dispose();
    const trigger = Array.from(list.querySelectorAll('button')).find((b) => b.dataset.ticket === selected);
    if (trigger) trigger.focus({ preventScroll: true });
    else filters.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
  };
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
        activePreset: p.presetId,
        slots: { ...p.slots },
        bodyVariant: p.bodyVariant,
        tints: {},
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
  function show(id: string, reveal = false) {
    medal.classList.remove('lit');
    selected = id;
    error = '';
    revealing = reveal;
    if (!dialog.open) dialog.showModal();
    drawDialog();
    void preview(outfit(id)!);
    dialog.scrollTop = 0;
    actions.querySelector('button')?.focus({ preventScroll: true });
  }
  async function run(action: () => Promise<void>, failure: string) {
    if (busy) return;
    busy = true;
    error = '';
    drawDialog();
    try {
      await action();
    } catch {
      error = failure;
    } finally {
      busy = false;
      if (dialog.open) {
        drawDialog();
        actions.querySelector('button')?.focus({ preventScroll: true });
      }
    }
  }
  function countLabel(count: number) {
    return count === 1 ? t('ticketSingle') : t('ticketCount').replace('{count}', String(count));
  }
  function drawDialog() {
    const p = outfit(selected)!;
    const missing = pendingParts(data, catalog);
    const ready = missing.some((k) => catalog[k] === selected);
    const owned = parts(selected).every((k) => Object.hasOwn(data.collection, k));
    const index = replay.indexOf(selected);
    const earned = data.achievements.some((a) => a.id === selected && a.unlockedOn);
    const badge = badgeView(selected, earned);
    if (badge.secret) {
      dialog.close();
      return;
    }
    const src = badge.src;
    if (artwork.getAttribute('src') !== src) artwork.src = src;
    medal.classList.toggle('pending', ready);
    title.replaceChildren(
      el(
        'small',
        revealing
          ? t('ticketCollected') + ' · ' + (index + 1) + '/' + replay.length
          : t(earned ? 'achievement.' + selected : 'ticketLocked'),
      ),
      el('span', t(p.presetId)),
    );
    const names = (keys: string[]) => keys.map((k) => t('part.' + k)).join(' · ');
    content.replaceChildren();
    if (!ready)
      content.append(el('p', names(revealing ? added.filter((k) => catalog[k] === selected) : parts(selected))));
    actions.replaceChildren();
    const close = button(t(revealing && index + 1 < replay.length ? 'ticketSkip' : 'ticketClose'), () =>
      dialog.close(),
    );
    actions.append(close);
    if (ready) {
      content.append(el('strong', t('ticketBatch') + ' · ' + countLabel(missing.length), 'ticket-summary'));
      for (const goal of new Set(missing.map((k) => catalog[k]))) {
        const batch = el('div', '', 'ticket-batch');
        const details = el('div');
        const keys = missing.filter((k) => catalog[k] === goal);
        details.append(el('strong', t(outfit(goal)!.presetId)), el('small', names(keys)));
        batch.append(badgeIcon(badgeView(goal, true).src), details, el('small', '×' + keys.length));
        content.append(batch);
      }
      actions.append(
        button(
          t(error === 'ticketError' ? 'ticketRetry' : error === 'ticketChanged' ? 'ticketReconfirm' : 'claimAll') +
            ' · ' +
            countLabel(missing.length),
          () =>
            void run(async () => {
              const result = await claim();
              if (!result.added.length) {
                error = result.changed ? 'ticketChanged' : 'ticketError';
                return;
              }
              added = result.added;
              replay = [...new Set(added.map((k) => catalog[k]))].sort(
                (a, b) => Number(b === selected) - Number(a === selected),
              );
              revealing = true;
              if (selected !== replay[0]) show(replay[0], true);
              celebrate(medal, 'lit');
              dialog.scrollTop = 0;
            }, 'ticketError'),
          true,
        ),
      );
    } else if (owned && error !== 'ticketChanged') {
      if (revealing && index + 1 < replay.length)
        actions.append(
          button(t('ticketNext'), () => {
            show(replay[index + 1], true);
          }),
        );
      if (
        !revealing &&
        replay.includes(selected) &&
        replay.every((id) => data.achievements.some((a) => a.id === id && a.unlockedOn))
      )
        actions.append(
          button(t('ticketReplay'), () => {
            show(replay[0], true);
          }),
        );
      content.append(el('small', t('ticketReplace')));
      actions.append(
        button(
          t('ticketWear'),
          () =>
            void run(async () => {
              await wear(p);
              dialog.close();
            }, 'skinError'),
          true,
        ),
      );
    } else if (error !== 'ticketChanged') {
      content.append(el('strong', t('ticketLocked') + ' · ' + t('achievement.' + selected)));
    }
    if (ready) actions.querySelector('[value="proceed"]')?.prepend(icon('claim'));
    if (error || busy) content.append(el('p', t(error || 'ticketLoading'), 'ticket-message'));
    for (const b of actions.querySelectorAll('button')) b.disabled = busy;
  }

  function render(snapshot: Snapshot, number: Intl.NumberFormat) {
    const signature = JSON.stringify([
      snapshot.collection,
      snapshot.achievements,
      document.documentElement.lang,
      filter,
      settings().activePreset,
    ]);
    if (lastRender === signature) return;
    lastRender = signature;
    // Compare consecutive snapshots, before filtering. Initial load and UI-only
    // rerenders never synthesize an unlock, even after switching tabs.
    const previouslyLocked = new Set(data.achievements.filter((a) => !a.unlockedOn).map((a) => a.id));
    data = snapshot;
    if (added.some((k) => !Object.hasOwn(data.collection, k))) {
      replay = [];
      added = [];
      revealing = false;
    }
    const missing = pendingParts(data, catalog);
    const goals = new Set(missing.map((k) => catalog[k]));
    const active = document.activeElement;
    const focused =
      list.contains(active) || filters.contains(active) ? (active as HTMLElement).dataset.ticket : undefined;
    const options = ['ticketAll', 'availableReward', 'ticketProgress', 'ticketEarned', 'ticketLocked'];
    filters.replaceChildren(
      ...options.map((key) => {
        const b = button(t(key) + (key === 'availableReward' ? ' · ' + goals.size : ''), () => {
          filter = key;
          render(data, number);
        });
        b.dataset.ticket = key;
        b.setAttribute('aria-pressed', String(key === filter));
        return b;
      }),
    );
    const rows = [];
    for (const a of [...data.achievements].sort((a, b) => Number(goals.has(b.id)) - Number(goals.has(a.id)))) {
      const badge = badgeView(a.id, !!a.unlockedOn);
      const state = goals.has(a.id)
        ? 'availableReward'
        : a.unlockedOn
          ? 'ticketEarned'
          : !badge.secret && a.current
            ? 'ticketProgress'
            : 'ticketLocked';
      if (filter !== 'ticketAll' && filter !== state && !(filter === 'ticketEarned' && a.unlockedOn)) continue;
      const p = outfit(a.id);
      const row = el('li', '', 'ticket ' + state);
      const header = el('div', '', 'ticket-line');
      const copy = el('div', '', 'my-achievement-copy');
      const name = badge.secret ? badge.label : t(badge.label);
      const minutes = a.id.startsWith('together-');
      const progress =
        number.format(minutes ? Math.floor(a.current / 60) : a.current) +
        ' / ' +
        number.format(minutes ? a.target / 60 : a.target);
      copy.append(
        el(
          'small',
          badge.secret
            ? t('hint.' + a.id)
            : a.unlockedOn
              ? t('myAchievementUnlocked').replace('{date}', a.unlockedOn)
              : minutes
                ? t('myAchievementMinutes').replace('{progress}', progress)
                : progress,
        ),
      );
      const mark = el('span', '', 'ticket-medal');
      mark.append(badgeIcon(badge.src));
      const ready = goals.has(a.id);
      mark.classList.toggle('pending', ready);
      if (a.unlockedOn && previouslyLocked.has(a.id) && !dialog.open && !list.closest('[hidden]')) {
        celebrate(mark, 'arrived');
      }
      const stamp = el(
        'span',
        t(ready ? 'ticketPending' : a.unlockedOn && p ? 'ticketCollected' : state),
        'ticket-stamp',
      );
      if (a.unlockedOn && !ready) stamp.prepend(icon('done'));
      const label = el('div', '', 'ticket-label');
      label.append(el('strong', name), stamp);
      copy.prepend(label);
      header.append(mark, copy);
      row.append(header);
      if (!badge.secret && !a.unlockedOn) {
        const bar = el('progress', '', 'my-achievement-progress');
        bar.max = a.target;
        bar.value = a.current;
        bar.setAttribute('aria-label', name);
        row.append(bar);
      }
      if (p && !badge.secret) {
        const footer = el('div', '', 'ticket-line ticket-reward');
        const info = el('div', '', 'my-achievement-copy');
        const ids = parts(a.id);
        const count = ids.filter((k) => Object.hasOwn(data.collection, k)).length;
        info.append(
          el('strong', t(p.presetId)),
          el(
            'small',
            (count === ids.length && settings().activePreset === p.presetId ? t('ticketWorn') : t('claimed')) +
              ' ' +
              count +
              '/' +
              ids.length,
          ),
        );
        const b = button(
          t(ready ? 'ticketClaim' : 'ticketTry'),
          () => {
            show(a.id);
          },
          ready,
        );
        b.prepend(icon(ready ? 'claim' : 'try'));
        b.dataset.ticket = a.id;
        footer.append(badgeIcon(portrait(p)), info, b);
        row.append(footer);
      }
      rows.push(row);
    }
    list.replaceChildren(...(rows.length ? rows : [el('li', t('ticketEmpty'), 'my-status')]));
    if (focused)
      (
        Array.from(list.parentElement!.querySelectorAll<HTMLButtonElement>('[data-ticket]')).find(
          (b) => b.dataset.ticket === focused,
        ) ?? filters.querySelector('button')
      )?.focus({ preventScroll: true });
    if (dialog.open) drawDialog();
  }
  return { render, dialog };
}
