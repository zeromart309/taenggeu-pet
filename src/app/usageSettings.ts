import { bindTickets } from './rewardTickets';
import { bounded, claimReward, type Achievement } from './rewardState';
import type { BuiltinPreset } from '../workshop/catalog';
import type { AppSettings } from '../state/types';
import rewards from '../workshop/rewards.json';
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
  actions.append(reset);
  achievements.after(actions);
  reset.onclick = () => {
    if (confirm(translate('clearCollection') + '?')) void refresh('update_collection', { clear: true });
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

  function renderAchievements(data: Summary | undefined, number: Intl.NumberFormat): void {
    const items = data?.achievements ?? [];
    achievementsStatus.textContent = items.length
        ? translate('myAchievementsCount').replace('{count}', String(items.filter((item) => item.unlockedOn).length)).replace('{total}', String(items.length))
        : '';
    if (data && !data.enabled) achievementsStatus.textContent += ' · ' + translate('myAchievementsDisabled');
    if (items.some(item => item.id.startsWith('album-') && !item.unlockedOn)) {
      achievementsStatus.textContent += ' · ' + translate('albumTracking');
    }
    reset.textContent = translate('clearCollection');
    reset.hidden = !Object.keys(data?.collection ?? {}).length;
    reset.disabled = busy;
    if (failed) achievementsStatus.textContent += ' · ' + translate('usageError');
    if (data) tickets.render(data, number);
  }

  function notifyCollection() {
    try { localStorage.setItem('taenggeu.collectionChanged', String(Date.now())); } catch { /* storage unavailable */ }
    window.dispatchEvent(new Event('taenggeu:collection-changed'));
  }

  const tickets = bindTickets(achievements, translate, settings, wear, async (achievementId) => {
    if (busy || !summary) throw new Error('Usage unavailable');
    busy = true;
    try {
      const batch = await claimReward(achievementId, summary, rewards, () => bounded(request('get_usage')),
        expectedParts => bounded(request('update_collection', { clear: false, achievementId, expectedParts })));
      summary = batch.result;
      if (batch.added.length || batch.changed) notifyCollection();
      failed = false;
      return batch;
    } finally {
      busy = false;
      render();
    }
  });

  const render = () => {
    const selected = period.value as 'today' | 'lastSevenDays' | 'allTime';
    const data = summary?.[selected];
    const number = new Intl.NumberFormat(document.documentElement.lang);
    enabled.checked = summary?.enabled ?? false;
    enabled.disabled = busy || !summary;
    clear.disabled = busy || !summary;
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
    renderAchievements(summary, number);
  };

  const refresh = async (command: string, args?: Record<string, unknown>) => {
    if (busy || tickets.dialog.open) return;
    busy = true;
    render();
    try {
      const operation = request(command, args);
      summary = await (command === 'get_usage' ? bounded(operation) : operation);
      if (command === 'update_collection') {
        notifyCollection();
      }
      failed = false;
    } catch (error) {
      console.error(error);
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
    tab.click();
    requestAnimationFrame(() => document.getElementById('my-achievements')!.scrollIntoView({ block: 'start' }));
  }
  window.addEventListener('storage', openWall);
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
