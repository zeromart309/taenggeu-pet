import { rememberSkin } from './recentSkins';
import { createWorkshopTranslator } from '../i18n/workshop';
import type { Language } from '../i18n';
import { isTauriRuntime, listWorkshopPacks, wearPart } from '../platform/bridge';
import type { AppSettings, InstalledWorkshopPack } from '../state/types';
import { BUILTIN_PARTS, BUILTIN_PRESETS, guestWear, isPartLocked, lockedPresetPart, type BuiltinPreset } from '../workshop/catalog';

const portraits = import.meta.glob<string>('../sync/portraits/*.webp', { eager: true, query: '?url', import: 'default' });

function installedSkins(packs: InstalledWorkshopPack[]): BuiltinPreset[] {
  return packs.flatMap(({ manifest, skins }) => (skins ?? []).flatMap(({ presetId, name, slots }) => {
    const bodyFinish = slots.bodyFinish ?? slots.body_finish;
    if (!bodyFinish || !BUILTIN_PARTS.some(p => p.slot === 'body_finish' && p.partId === bodyFinish)
      || !BUILTIN_PARTS.some(p => p.slot === 'shell' && p.partId === slots.shell)) return [];
    return [{
      presetId: `pack:${manifest.packId}/${presetId}`,
      name: name || manifest.name,
      bodyVariant: 'regular' as const,
      slots: { bodyFinish, shell: slots.shell, face: 'official-omega', headwear: null, eyewear: null, keyboard: null },
    }];
  }));
}

export function bindMyTaenggeu(
  translate: (key: string) => string,
  collected: () => Set<string>,
  apply: (preset: BuiltinPreset) => Promise<void>,
  commit: (run: () => Promise<AppSettings>) => Promise<void>,
): (settings: AppSettings) => void {
  const host = document.getElementById('quick-skins')!;
  const parts = document.getElementById('wear-parts')!;
  const title = document.getElementById('my-skin')!;
  let installed: BuiltinPreset[] = [];
  let expanded = false;
  let current: AppSettings;
  let revision = 0;
  let busy = false;
  document.getElementById('my-edit-appearance')!.onclick = () => {
    const tab = document.getElementById('tab-appearance')!;
    tab.click();
    tab.focus();
  };

  const rows = (['headwear', 'eyewear', 'keyboard', 'mouse'] as const).map(slot => {
    const row = document.createElement('label');
    row.className = 'settings-row';
    const label = document.createElement('span');
    const select = document.createElement('select');
    select.id = 'wear-' + slot;
    const category = slot === 'mouse' ? 'keyboard' : slot;
    if (category !== 'keyboard') select.add(new Option('', ''));
    for (const part of BUILTIN_PARTS.filter(p => p.slot === category)) select.add(new Option('', part.partId));
    select.onchange = () => {
      const id = select.value;
      if (isPartLocked(id, collected(), isTauriRuntime)) return render(current);
      void change(() => commit(() => wearPart(slot, id || null)));
    };
    row.append(label, select);
    parts.append(row);
    return { slot, label, select };
  });

  async function change(run: () => Promise<void>) {
    if (busy) return;
    busy = true;
    render(current);
    try { await run(); }
    finally { busy = false; render(current); }
  }

  async function refresh() {
    const request = ++revision;
    try {
      const skins = installedSkins(await listWorkshopPacks());
      if (request !== revision) return;
      installed = skins;
      if (current) render(current);
    } catch (error) { console.error(error); }
  }
  window.addEventListener('focus', () => void refresh());
  let lastKey = '';
  function render(settings: AppSettings) {
    if (!current || current.skinDirectory !== settings.skinDirectory) void refresh();
    current = settings;
    const { activePreset, slots, mouseTheme } = settings;
    const lang = document.documentElement.lang as Language;
    const guest = guestWear(collected(), isTauriRuntime);
    document.getElementById('guest-wear-hint')!.hidden = !guest;
    const lockLabel = translate(guest ? 'wearLogin' : 'skinLocked');
    const key = JSON.stringify([guest, activePreset, slots, mouseTheme, lang, expanded, busy, installed, [...collected()]]);
    if (lastKey === key) return;
    lastKey = key;
    const t = createWorkshopTranslator(lang);
    for (const { slot, label, select } of rows) {
      label.textContent = slot === 'mouse' ? translate('wearMouse') : t('slot.' + slot);
      select.disabled = busy;
      for (const option of select.options) {
        option.disabled = isPartLocked(option.value, collected(), isTauriRuntime);
        const name = slot === 'mouse' || slot === 'keyboard'
          ? translate('wear.' + option.value)
          : option.value ? t('part.' + option.value) : translate('wearNone');
        option.text = name
          + (option.disabled ? ' · ' + lockLabel : '');
      }
      select.value = (slot === 'mouse' ? mouseTheme ?? slots.keyboard : slots[slot]) ?? '';
    }

    const skins = new Map([...BUILTIN_PRESETS, ...installed].map(p => [p.presetId, p]));
    if (!skins.has(activePreset)) skins.set(activePreset, {
      presetId: activePreset, name: translate('customSkin'), bodyVariant: settings.bodyVariant, slots,
    });
    const name = (p: BuiltinPreset) => BUILTIN_PRESETS.includes(p) ? translate(p.presetId) : p.name;
    title.textContent = name(skins.get(activePreset)!);
    const recent = guest ? [activePreset] : rememberSkin(activePreset);
    const focus = host.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.skin : null;
    host.replaceChildren();
    host.classList.toggle('expanded', expanded);
    for (const id of new Set([...recent, ...skins.keys()])) {
      const p = skins.get(id);
      if (!p) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.skin = id;
      button.setAttribute('aria-pressed', String(id === activePreset));
      const locked = !!lockedPresetPart(p, collected(), isTauriRuntime);
      button.disabled = busy || locked;
      button.title = name(p) + (locked ? ' · ' + lockLabel : '');
      button.setAttribute('aria-label', button.title);
      const portrait = BUILTIN_PRESETS.includes(p) ? p :
        BUILTIN_PRESETS.find(item => item.slots.shell === p.slots.shell) ?? BUILTIN_PRESETS[0];
      const img = document.createElement('img');
      img.src = portraits['../sync/portraits/' + portrait.presetId + '.webp'];
      img.alt = '';
      const caption = document.createElement('span');
      caption.textContent = name(p);
      button.append(img, caption);
      if (locked) button.classList.add('locked');
      button.onclick = () => {
        if (!locked && id !== current.activePreset) void change(() => apply(p));
      };
      host.append(button);
    }
    const more = document.createElement('button');
    more.type = 'button';
    more.dataset.skin = 'more';
    more.title = translate(expanded ? 'fewerSkins' : 'allSkins');
    more.setAttribute('aria-label', more.title);
    more.setAttribute('aria-expanded', String(expanded));
    more.textContent = expanded ? '−' : '···';
    more.onclick = () => { expanded = !expanded; render(current); };
    host.append(more);
    if (focus) Array.from(host.children).find((b): b is HTMLButtonElement =>
      b instanceof HTMLButtonElement && b.dataset.skin === focus)?.focus({ preventScroll: true });
  }
  return render;
}
