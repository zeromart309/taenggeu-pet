import { previewRewards } from '../platform/rewardPreview';
import { notifySettings } from './settingsFeedback';
import { enhanceSegments } from './settingsSegments';
import { bindTickets } from './rewardTickets';
import { bounded, type Achievement } from './rewardState';
import { BUILTIN_PRESETS, type BuiltinPreset } from '../workshop/catalog';
import type { AppSettings } from '../state/types';
import { invoke } from '@tauri-apps/api/core';

type Totals = { seconds: number; keyPresses: number; mouseClicks: number };
type Daily = Totals & { date: string };

export type Summary = {
  enabled: boolean;
  inputAvailable: boolean;
  today: Totals;
  lastSevenDays: Totals;
  allTime: Totals;
  daily: Daily[];
  achievements: Achievement[];
  collection: Record<string, number>;
};

export function bindUsageSettings(translate: (key: string) => string,
  settings: () => AppSettings, wear: (preset: BuiltinPreset) => Promise<void>,
  request: (command: string, args?: Record<string, unknown>) => Promise<Summary> = invoke,
): () => void {
  const section = document.getElementById('usage-section')!;
  const enabled = document.querySelector<HTMLInputElement>('#usage-enabled')!;
  const clear = document.querySelector<HTMLButtonElement>('#usage-clear')!;
  const period = document.querySelector<HTMLSelectElement>('#usage-period')!;
  const status = document.getElementById('usage-status')!;
  const trend = document.getElementById('usage-trend')!;
  const metric = document.querySelector<HTMLSelectElement>('#usage-chart-metric')!;
  const achievements = document.getElementById('my-achievements-list')!;
  const reset = document.createElement('button');
  reset.type = 'button';
  const actions = document.createElement('div');
  actions.className = 'settings-row my-actions';
  actions.hidden = true;
  actions.append(reset);
  achievements.after(actions);
  reset.onclick = async () => {
    if (!confirm(translate('albumReset') + '?')) return;
    reset.disabled = true;
    try { await wear(BUILTIN_PRESETS.find(p => p.presetId === 'classic-fresh-taenggeu')!); }
    catch { notifySettings(translate('skinError'), 'error'); }
    finally { reset.disabled = false; }
  };
  const achievementsStatus = document.getElementById('my-achievements-status')!;
  const dialog = document.querySelector<HTMLDialogElement>('#usage-clear-dialog')!;
  let summary: Summary | undefined;
  let busy = false;
  let failed = false;

  const formatDate = (date: string) => new Intl.DateTimeFormat(document.documentElement.lang, {
    month: 'numeric', day: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));

  function renderTrend(days: Daily[], number: Intl.NumberFormat): void {
    const key = metric.value as keyof Totals;
    const hasValues = days.some(day => day[key] > 0);
    document.getElementById('trend-empty')!.hidden = hasValues;
    if (!hasValues) {
      trend.replaceChildren();
      return;
    }
    const max = Math.max(1, ...days.map((day) => day[key]));
    trend.replaceChildren(...days.map((day) => {
      const item = document.createElement('li');
      const track = document.createElement('span');
      track.className = 'my-trend-track';
      track.setAttribute('aria-hidden', 'true');
      const bar = document.createElement('span');
      bar.className = 'my-trend-bar';
      bar.style.height = `${(day[key] / max) * 100}%`;
      track.append(bar);
      const label = document.createElement('small');
      label.textContent = formatDate(day.date);
      const value = key === 'seconds'
        ? new Intl.NumberFormat(document.documentElement.lang, { style: 'unit', unit: 'minute', maximumFractionDigits: 1 }).format(day.seconds / 60)
        : number.format(day[key]);
      const detail = document.createElement('small');
      detail.textContent = key === 'seconds' ? number.format(Math.round(day.seconds / 60)) : value;
      item.title = `${label.textContent} · ${value}`;
      item.setAttribute('aria-label', item.title);
      item.append(track, label, detail);
      return item;
    }));
  }

  function renderAchievements(data: Summary | undefined): void {
    const items = data?.achievements ?? [];
    achievementsStatus.textContent = items.length
        ? translate('myAchievementsCount').replace('{count}', String(items.filter((item) => item.unlockedOn).length)).replace('{total}', String(items.length))
        : '';
    reset.textContent = translate('albumReset');
    actions.hidden = !Object.keys(data?.collection ?? {}).length;
    reset.disabled = busy;
    if (failed) achievementsStatus.textContent = translate('usageError');
    if (data) tickets.render(data);
  }

  const tickets = bindTickets(achievements, translate, settings, wear);
  const query = new URLSearchParams(location.search);
  let destination = import.meta.env.DEV && query.has('rewardDemo')
    ? query.get('destination') ?? undefined : undefined;
  const render = () => {
    const selected = period.value as 'today' | 'lastSevenDays' | 'allTime';
    const data = summary?.[selected];
    const empty = !!summary && !summary.enabled && !Object.values(summary.allTime).some(Boolean);
    period.closest<HTMLElement>('.settings-row')!.hidden = empty;
    section.querySelector<HTMLElement>('.my-stats')!.hidden = empty;
    metric.closest<HTMLElement>('.settings-row')!.hidden = empty;
    const number = new Intl.NumberFormat(document.documentElement.lang);
    enabled.checked = summary?.enabled ?? false;
    enabled.disabled = busy || !summary;
    clear.disabled = busy || !summary || previewRewards;
    document.getElementById('usage-time')!.textContent = data
      ? new Intl.NumberFormat(document.documentElement.lang, {
        style: 'unit', unit: 'minute', maximumFractionDigits: 1,
      }).format(data.seconds / 60)
      : '—';
    document.getElementById('usage-keys')!.textContent = data ? number.format(data.keyPresses) : '—';
    document.getElementById('usage-clicks')!.textContent = data ? number.format(data.mouseClicks) : '—';
    status.textContent = failed
      ? translate('usageError')
      : summary?.enabled && !summary.inputAvailable ? translate('usageInputUnavailable') : '';
    renderTrend(summary?.daily ?? [], number);
    renderAchievements(summary);
  };

  // Only the originating pet sends this signal. Wait for fresh data before
  // animating, since the initial busy render still holds the locked scene.
  const pendingFlash = new Set<string>();
  const refresh = async (command: string, args?: Record<string, unknown>) => {
    if (busy || tickets.dialog.open) return;
    busy = true;
    render();
    try {
      const operation = request(command, args);
      const previous = summary?.collection;
      summary = await (command === 'get_usage' ? bounded(operation) : operation);
      if (previewRewards) summary = (await import('./rewardDemo')).previewSummary(summary);
      if (previous && JSON.stringify(previous) !== JSON.stringify(summary.collection)) {
        window.dispatchEvent(new Event('taenggeu:collection-changed'));
        localStorage.setItem('taenggeu.collectionChanged', String(Date.now()));
      }
      if (pendingFlash.size || destination !== undefined) tickets.render(summary);
      if (pendingFlash.size) {
        const ids = summary.achievements.filter(a => a.unlockedOn && pendingFlash.has(a.id)).map(a => a.id);
        tickets.flash(ids);
        ids.forEach(id => pendingFlash.delete(id));
      }
      if (destination !== undefined) {
        tickets.open(destination);
        destination = undefined;
      }
      failed = false;
      if (command === 'clear_usage') notifySettings(translate('usageCleared'), 'success');
    } catch (error) {
      console.error(error);
      if (command !== 'get_usage') notifySettings(translate('usageError'), 'error');
      failed = true;
    } finally {
      busy = false;
      render();
    }
  };

  document.getElementById('usage-preview')!.hidden = true;
  section.hidden = false;
  document.getElementById('my-achievements')!.hidden = false;
  metric.addEventListener('change', render);
  enabled.addEventListener('change', () => void refresh('set_usage_enabled', { enabled: enabled.checked }));
  period.addEventListener('change', render);
  enhanceSegments(period);
  enhanceSegments(metric);
  clear.addEventListener('click', () => {
    dialog.returnValue = '';
    dialog.showModal();
  });
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'clear') void refresh('clear_usage');
  });
  const tab = document.getElementById('tab-myTaenggeu')!;
  // The settings window may already exist or still be starting.
  function openWall() {
    const key = 'taenggeu.openAchievements';
    const requested = Number(localStorage.getItem(key));
    if (!requested) return;
    localStorage.removeItem(key);
    if (Date.now() - requested > 30000) return;
    destination = localStorage.getItem('taenggeu.albumDestination') ?? '';
    localStorage.removeItem('taenggeu.albumDestination');
    tab.click();
    void refresh('get_usage');
    requestAnimationFrame(() => document.getElementById('my-achievements')!.scrollIntoView({ block: 'start' }));
  }
  window.addEventListener('taenggeu:account-change',()=>void refresh('get_usage'));
  window.addEventListener('storage', openWall);
  window.addEventListener('storage', event => {
    if (event.key !== 'taenggeu.albumFlash' || !event.newValue || tickets.dialog.open ||
        document.hidden || achievements.closest('[hidden]')) return;
    const { ids } = JSON.parse(event.newValue);
    if (!Array.isArray(ids)) return;
    ids.forEach(id => pendingFlash.add(id));
    void refresh('get_usage');
  });
  openWall();
  for (const page of [tab, document.getElementById('tab-usage')!]) {
    new MutationObserver(() => {
      if (page.getAttribute('aria-selected') === 'true') void refresh('get_usage');
    }).observe(page, { attributes: true, attributeFilter: ['aria-selected'] });
  }
  void refresh('get_usage');
  window.setInterval(() => {
    if (document.visibilityState === 'visible' && (!section.closest('[hidden]') || !achievements.closest('[hidden]'))) void refresh('get_usage');
  }, 5000);
  return render;
}
