import { invoke } from '@tauri-apps/api/core';

type Totals = { seconds: number; keyPresses: number; mouseClicks: number };
type Summary = {
  enabled: boolean;
  inputAvailable: boolean;
  today: Totals;
  lastSevenDays: Totals;
  allTime: Totals;
};

export function bindUsageSettings(translate: (key: string) => string): () => void {
  const section = document.getElementById('usage-section')!;
  const enabled = document.querySelector<HTMLInputElement>('#usage-enabled')!;
  const clear = document.querySelector<HTMLButtonElement>('#usage-clear')!;
  const period = document.querySelector<HTMLSelectElement>('#usage-period')!;
  const status = document.getElementById('usage-status')!;
  const dialog = document.querySelector<HTMLDialogElement>('#usage-clear-dialog')!;
  let summary: Summary | undefined;
  let busy = false;
  let failed = false;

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
  };

  const refresh = async (command: string, args?: Record<string, unknown>) => {
    if (busy) return;
    busy = true;
    render();
    try {
      summary = await invoke<Summary>(command, args);
      failed = false;
    } catch (error) {
      console.error(error);
      failed = true;
    } finally {
      busy = false;
      render();
    }
  };

  section.hidden = false;
  enabled.addEventListener('change', () => void refresh('set_usage_enabled', { enabled: enabled.checked }));
  period.addEventListener('change', render);
  clear.addEventListener('click', () => {
    dialog.returnValue = '';
    dialog.showModal();
  });
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'clear') void refresh('clear_usage');
  });
  void refresh('get_usage');
  window.setInterval(() => {
    if (document.visibilityState === 'visible' && !section.closest('[hidden]')) void refresh('get_usage');
  }, 5000);
  return render;
}
