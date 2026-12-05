import { changeSkinDirectory, getSkinDirectory, openSkinDirectory } from '../platform/bridge';
import type { createDesktopTranslator } from '../i18n/desktop';
import type { AppSettings } from '../state/types';

export function bindSkinDirectory(
  panel: HTMLElement,
  translate: ReturnType<typeof createDesktopTranslator>,
  onError: (key: string, error: unknown) => void,
): (settings: AppSettings) => void {
  const row = document.createElement('div');
  row.className = 'settings-row settings-folder-row';
  const info = document.createElement('div');
  const title = document.createElement('span');
  title.dataset.i18n = 'skinDirectory';
  title.textContent = translate('skinDirectory');
  const path = document.createElement('small');
  path.className = 'settings-folder-path';
  path.setAttribute('aria-live', 'polite');
  info.append(title, path);

  const actions = document.createElement('div');
  actions.className = 'settings-folder-actions';
  const copyLabel = document.createElement('label');
  const copy = document.createElement('input');
  copy.type = 'checkbox';
  const copyText = document.createElement('span');
  copyText.dataset.i18n = 'copyInstalledSkins';
  copyText.textContent = translate('copyInstalledSkins');
  copyLabel.append(copy, copyText);
  actions.append(copyLabel);
  const buttons = document.createElement('div');
  buttons.className = 'settings-actions';
  actions.append(buttons);
  row.append(info, actions);
  panel.append(row);

  const buttonsByKey = new Map<string, HTMLButtonElement>();
  let active = false;
  let current: string | null | undefined;

  function updateButtons(): void {
    for (const [key, button] of buttonsByKey) {
      button.disabled = active || (key === 'resetSkinDirectory' && current === null);
    }
    copy.disabled = active;
  }

  function setPath(value: string): void {
    path.textContent = value;
    path.title = value;
  }

  function button(key: string, action: () => Promise<unknown>): HTMLButtonElement {
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.i18n = key;
    control.textContent = translate(key);
    buttonsByKey.set(key, control);
    control.addEventListener('click', async () => {
      if (active) return;
      active = true;
      updateButtons();
      try {
        const selected = await action();
        if (typeof selected === 'string') setPath(selected);
      } catch (error) {
        onError('skinDirectoryError', error);
      } finally {
        active = false;
        updateButtons();
      }
    });
    return control;
  }

  buttons.append(
    button('chooseSkinDirectory', () => changeSkinDirectory(false, copy.checked)),
    button('openSkinDirectory', openSkinDirectory),
    button('resetSkinDirectory', () => changeSkinDirectory(true, copy.checked)),
  );

  return ({ skinDirectory }) => {
    if (current === skinDirectory) return;
    current = skinDirectory;
    updateButtons();
    if (skinDirectory !== null) {
      setPath(skinDirectory);
      return;
    }
    void getSkinDirectory().then((value) => {
      if (current === null) setPath(value);
    }).catch((error: unknown) => onError('skinDirectoryError', error));
  };
}
