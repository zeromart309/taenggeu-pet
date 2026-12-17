import { badgeIcon, badgeView } from './badges';
import rewards from '../workshop/rewards.json';
import { invoke } from '@tauri-apps/api/core';

type Totals = { seconds: number; keyPresses: number; mouseClicks: number };
type Daily = Totals & { date: string };
type Achievement = { id: string; current: number; target: number; unlockedOn: string | null };
type Summary = {
  enabled: boolean;
  inputAvailable: boolean;
  today: Totals;
  lastSevenDays: Totals;
  allTime: Totals;
  daily: Daily[];
  achievements: Achievement[];
  collection: Record<string, number>;
};

export function bindUsageSettings(translate: (key: string) => string): () => void {
  const section = document.getElementById('usage-section')!;
  const enabled = document.querySelector<HTMLInputElement>('#usage-enabled')!;
  const clear = document.querySelector<HTMLButtonElement>('#usage-clear')!;
  const period = document.querySelector<HTMLSelectElement>('#usage-period')!;
  const status = document.getElementById('usage-status')!;
  const trend = document.getElementById('usage-trend')!;
  const metric = document.querySelector<HTMLSelectElement>('#usage-chart-metric')!;
  const achievements = document.getElementById('my-achievements-list')!;
  const claim = document.createElement('button');
  const reset = document.createElement('button');
  claim.type = reset.type = 'button';
  const actions = document.createElement('div');
  actions.className = 'settings-row my-actions';
  actions.append(claim, reset);
  achievements.after(actions);
  claim.onclick = () => void refresh('update_collection', { clear: false });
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
    achievementsStatus.textContent = data && !data.enabled
      ? translate('myAchievementsDisabled')
      : items.length
        ? translate('myAchievementsCount').replace('{count}', String(items.filter((item) => item.unlockedOn).length)).replace('{total}', String(items.length))
        : '';
    if (items.some(item => item.id.startsWith('album-') && !item.unlockedOn)) {
      achievementsStatus.textContent += ' · ' + translate('albumTracking');
    }
    claim.textContent = translate('claimAll');
    reset.textContent = translate('clearCollection');
    reset.hidden = !Object.keys(data?.collection ?? {}).length;
    reset.disabled = busy;
    claim.disabled = busy || !Object.entries(rewards).some(([id, goal]) =>
      !data?.collection[id] && items.some(item => item.id === goal && item.unlockedOn));
    achievements.replaceChildren(...items.map((item) => {
      const row = document.createElement('li');
      row.className = 'settings-row';
      const copy = document.createElement('span');
      copy.className = 'my-achievement-copy';
      const name = document.createElement('strong');
      const badge = badgeView(item.id, !!item.unlockedOn);
      row.append(badgeIcon(badge.src));
      name.textContent = badge.secret ? badge.label : translate(badge.label);
      const detail = document.createElement('small');
      const minutes = item.id.startsWith('together-');
      const progressText = `${number.format(minutes ? Math.floor(item.current / 60) : item.current)} / ${number.format(minutes ? item.target / 60 : item.target)}`;
      detail.textContent = badge.secret ? translate("hint." + item.id) : item.unlockedOn
        ? translate('myAchievementUnlocked').replace('{date}', formatDate(item.unlockedOn))
        : minutes ? translate('myAchievementMinutes').replace('{progress}', progressText) : progressText;
      copy.append(name, detail);
      for (const [id, goal] of Object.entries(rewards)) {
        if (badge.secret || goal !== item.id) continue;
        const reward = document.createElement('small');
        const state = data?.collection[id] ? translate('claimed') : item.unlockedOn ? translate('availableReward') : '🔒';
        reward.textContent = state + ' · ' + translate('part.' + id);
        copy.append(reward);
      }
      row.append(copy);
      if (!item.unlockedOn && !badge.secret) {
        const progress = document.createElement('progress');
        progress.className = 'my-achievement-progress';
        progress.max = item.target;
        progress.value = item.current;
        progress.setAttribute('aria-label', name.textContent);
        row.append(progress);
      }
      return row;
    }));
  }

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
    if (busy) return;
    busy = true;
    render();
    try {
      summary = await invoke<Summary>(command, args);
      if (command === 'update_collection') {
        localStorage.setItem('taenggeu.collectionChanged', String(Date.now()));
        window.dispatchEvent(new Event('taenggeu:collection-changed'));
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
    requestAnimationFrame(() => achievements.scrollIntoView({ block: 'start' }));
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
