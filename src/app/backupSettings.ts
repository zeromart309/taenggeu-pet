import { notifySettings } from './settingsFeedback';
import { invoke } from '@tauri-apps/api/core';

type BackupPreview = {
  packs: number;
  hasPresets: boolean;
  hasDraft: boolean;
  hasUsage: boolean;
  collection: string[];
  conflicts: string[];
};

export function bindBackupSettings(translate: (key: string) => string): () => void {
  const section = document.getElementById('backup-section')!;
  const exportButton = document.querySelector<HTMLButtonElement>('#backup-export')!;
  const preferences = document.querySelector<HTMLButtonElement>('#preferences-export')!;
  const importButton = document.querySelector<HTMLButtonElement>('#backup-import')!;
  const includeUsage = document.querySelector<HTMLInputElement>('#backup-include-usage')!;
  const dialog = document.querySelector<HTMLDialogElement>('#backup-preview')!;
  const confirm = document.querySelector<HTMLButtonElement>('#backup-confirm')!;
  const summary = document.getElementById('backup-summary')!;
  const status = document.getElementById('backup-status')!;
  let preview: BackupPreview | undefined;
  let statusKey = '';
  let busy = false;

  function render(): void {
    preferences.disabled = busy;
    exportButton.disabled = busy;
    importButton.disabled = busy;
    status.textContent = statusKey ? translate(statusKey) : '';
    if (!preview) return;
    summary.replaceChildren();
    const items = [translate('backupPreferences')];
    if (preview.hasPresets) items.push(translate('backupPresets'));
    if (preview.hasDraft) items.push(translate('backupDraft'));
    for (const id of preview.collection ?? []) items.push(translate('part.' + id));
    if (preview.hasUsage) items.push(translate('usageTitle'));
    items.push(translate('backupPacks').replace('{count}', String(preview.packs)));
    if (preview.conflicts.length) {
      items.push(translate('backupConflicts').replace('{packs}', preview.conflicts.join(', ')));
    }
    for (const item of items) {
      const row = document.createElement('li');
      row.textContent = item;
      summary.append(row);
    }
    confirm.disabled = preview.conflicts.length > 0;
  }

  async function run(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    statusKey = '';
    render();
    try {
      await work();
    } catch (error) {
      console.error(error);
      statusKey = String(error).includes('Close the workshop') ? 'backupCloseWorkshop' : 'backupError';
    } finally {
      busy = false;
      if (statusKey) notifySettings(translate(statusKey), statusKey === 'backupExported' ? 'success' : 'error');
      statusKey = '';
      render();
    }
  }

  section.hidden = false;
  void invoke<boolean>('settings_recovered').then((recovered) => {
    if (recovered && !statusKey) {
      statusKey = 'backupSettingsRecovered';
      render();
    }
  }).catch(console.error);
  function exportBackup(preferencesOnly: boolean) {
    return run(async () => {
      const include = !preferencesOnly && includeUsage.checked;
      if (await invoke<boolean>('export_user_backup', { includeUsage: include, preferencesOnly })) {
        statusKey = 'backupExported';
      }
    });
  }
  preferences.addEventListener('click', () => void exportBackup(true));
  exportButton.addEventListener('click', () => void exportBackup(false));
  importButton.addEventListener('click', () => void run(async () => {
    preview = await invoke<BackupPreview | undefined>('preview_user_backup');
    if (preview) {
      dialog.returnValue = '';
      render();
      dialog.showModal();
    }
  }));
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'restore' && preview && preview.conflicts.length === 0) {
      void run(async () => { await invoke('restore_user_backup'); });
    } else {
      void invoke('dismiss_user_backup').catch(console.error);
    }
    preview = undefined;
  });
  return render;
}

export function bindWindowsStorage(translate: (key: string) => string): () => void {
  const panel = document.getElementById('windows-storage')!;
  const size = document.getElementById('cache-size')!;
  const status = document.getElementById('storage-status')!;
  const buttons = panel.querySelectorAll<HTMLButtonElement>('button');
  let message = '';
  const render = () => {
    status.hidden = !message;
    status.textContent = message ? translate(message) : '';
  };
  async function perform(action: string): Promise<void> {
    buttons.forEach(button => { button.disabled = true; });
    message = '';
    render();
    try {
      const bytes = await invoke<number>('manage_storage', { action });
      if (action === 'measure' || action === 'clear') {
        size.textContent = bytes < 1024 ? bytes + ' B' : bytes < 1048576
          ? Math.ceil(bytes / 1024) + ' KiB' : (bytes / 1048576).toFixed(1) + ' MiB';
      }
      if (action === 'clear') message = 'cacheCleared';
    } catch {
      message = 'storageError';
    } finally {
      if (action !== 'measure' && message) {
        notifySettings(translate(message), message === 'cacheCleared' ? 'success' : 'error');
        message = '';
      }
      buttons.forEach(button => { button.disabled = false; });
      render();
    }
  }
  panel.hidden = false;
  buttons.forEach(button => button.addEventListener('click', () => void perform(button.dataset.action!)));
  void perform('measure');
  return render;
}
