import { BUILTIN_PRESETS, lockedPresetPart } from '../workshop/catalog';
import { isTauriRuntime } from '../platform/bridge';
import { cloudText } from '../sync/copy';
import fallback from '../../src-tauri/icons/128x128.png';

const images = import.meta.glob<string>('../sync/portraits/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});
const preference = 'taenggeu.passport.portrait';
const classic = 'classic-fresh-taenggeu';

export function bindPortrait(translate: (key: string) => string, collected: () => ReadonlySet<string>) {
  const portrait = document.querySelector<HTMLImageElement>('#passport-portrait')!;
  const picker = document.getElementById('passport-portraits')!;
  const name = document.getElementById('passport-portrait-name')!;
  const failed = new Set<string>();
  let preferred = classic;
  let busy = false;
  try {
    preferred = localStorage.getItem(preference) || classic;
  } catch {
    /* memory only */
  }

  const choices = BUILTIN_PRESETS.flatMap((preset) => {
    const id = preset.presetId;
    const src = images['../sync/portraits/' + id + '.webp'];
    if (!src) return [];
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.preset = id;
    const thumbnail = new Image();
    thumbnail.alt = '';
    thumbnail.onerror = () => {
      failed.add(id);
      render(busy);
    };
    thumbnail.src = src;
    button.append(thumbnail);
    button.onclick = () => {
      if (busy || failed.has(id) || lockedPresetPart(preset, collected(), isTauriRuntime)) return;
      preferred = id;
      try {
        localStorage.setItem(preference, id);
      } catch {
        /* memory only */
      }
      render(false);
    };
    picker.append(button);
    return [{ id, preset, button, src }];
  });

  portrait.onerror = () => {
    if (!portrait.dataset.preset) return;
    failed.add(portrait.dataset.preset);
    render(busy);
  };
  function render(disabled: boolean) {
    busy = disabled;
    const available = choices.filter(
      ({ id, preset }) => !failed.has(id) && !lockedPresetPart(preset, collected(), isTauriRuntime),
    );
    const selected =
      available.find((item) => item.id === preferred) ?? available.find((item) => item.id === classic);
    const id = selected?.id ?? '';
    if (portrait.dataset.preset !== id) {
      portrait.dataset.preset = id;
      portrait.src = selected?.src ?? fallback;
    }
    name.textContent = selected ? translate(id) : cloudText('portraitFallback');
    portrait.alt = name.textContent;
    for (const item of choices) {
      const { button } = item;
      button.hidden = !available.includes(item);
      button.disabled = busy || button.hidden;
      button.title = translate(item.id);
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', String(item === selected));
    }
  }
  return { portrait, render };
}
