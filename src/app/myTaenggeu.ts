import { invoke } from '@tauri-apps/api/core';
import { getCameraPresetSpec } from '../engine/cameraPresets';
import { isTauriRuntime, openWorkshop } from '../platform/bridge';
import type { AppSettings, DeskProfileSummary } from '../state/types';
import { HEADPHONE_PART_ID, headphonePart } from '../workshop/headphonePalette';
import { BUILTIN_PRESETS } from '../workshop/catalog';

type ProfileAction = { kind: 'save'; name: string } | { kind: 'apply' | 'delete'; id: number };

export function bindMyTaenggeu(
  translate: (key: string) => string,
  commit: (run: () => Promise<AppSettings>) => Promise<void>,
): (settings: AppSettings) => void {
  const skin = document.getElementById('my-skin')!;
  const camera = document.getElementById('my-camera')!;
  const headphones = document.getElementById('my-headphones')!;
  const workshop = document.querySelector<HTMLButtonElement>('#my-open-workshop')!;
  const form = document.querySelector<HTMLFormElement>('#my-profile-form')!;
  const nameInput = document.querySelector<HTMLInputElement>('#my-profile-name')!;
  const list = document.getElementById('my-profile-list')!;
  const message = document.getElementById('my-profile-message')!;
  const deletion = document.querySelector<HTMLDialogElement>('#my-profile-delete')!;
  const question = document.getElementById('my-profile-delete-question')!;
  let profiles: DeskProfileSummary[] = [];
  let selectedForDeletion: DeskProfileSummary | undefined;
  let busy = false;
  let messageKey = '';
  let rendered: { profiles: DeskProfileSummary[]; language: string; busy: boolean } | undefined;

  function renderProfiles(): void {
    message.textContent = messageKey
      ? translate(messageKey)
      : profiles.length ? '' : translate('myNoProfiles');
    const language = document.documentElement.lang;
    form.querySelector('button')!.disabled = busy;
    if (rendered?.profiles === profiles && rendered.language === language && rendered.busy === busy) return;
    rendered = { profiles, language, busy };
    list.replaceChildren();
    for (const profile of profiles) {
      const row = document.createElement('li');
      row.className = 'settings-row';
      const name = document.createElement('span');
      name.textContent = profile.name;
      const actions = document.createElement('div');
      actions.className = 'my-row-actions';
      const apply = document.createElement('button');
      apply.type = 'button';
      apply.textContent = translate('myApplyProfile');
      apply.setAttribute('aria-label', `${apply.textContent} ${profile.name}`);
      apply.disabled = busy;
      apply.addEventListener('click', () => void run({ kind: 'apply', id: profile.id }));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = translate('myDeleteProfile');
      remove.setAttribute('aria-label', `${remove.textContent} ${profile.name}`);
      remove.disabled = busy;
      remove.addEventListener('click', () => {
        selectedForDeletion = profile;
        question.textContent = translate('myDeleteQuestion').replace('{name}', profile.name);
        deletion.returnValue = '';
        deletion.showModal();
      });
      actions.append(apply, remove);
      row.append(name, actions);
      list.append(row);
    }
  }

  async function run(action: ProfileAction): Promise<void> {
    if (busy) return;
    busy = true;
    messageKey = '';
    renderProfiles();
    try {
      await commit(() => invoke<AppSettings>('manage_desk_profile', { action }));
      if (action.kind === 'save') nameInput.value = '';
      messageKey = { save: 'myProfileSaved', apply: 'myProfileApplied', delete: 'myProfileDeleted' }[action.kind];
    } catch (error) {
      messageKey = {
        invalid_name: 'myProfileInvalid',
        duplicate_name: 'myProfileDuplicate',
        profile_limit: 'myProfileLimit',
        profile_missing: 'myProfileMissing',
      }[String(error)] ?? 'myProfileError';
    } finally {
      busy = false;
      renderProfiles();
    }
  }

  document.getElementById('my-edit-appearance')!.addEventListener('click', () => {
    const tab = document.querySelector<HTMLButtonElement>('#tab-appearance')!;
    tab.click();
    tab.focus();
  });
  workshop.addEventListener('click', () => void openWorkshop().catch(console.error));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void run({ kind: 'save', name: nameInput.value });
  });
  deletion.addEventListener('close', () => {
    const profile = selectedForDeletion;
    selectedForDeletion = undefined;
    if (profile && deletion.returnValue === 'delete') void run({ kind: 'delete', id: profile.id });
  });

  document.getElementById('my-profiles')!.hidden = !isTauriRuntime;
  const previewNote = document.getElementById('my-preview-note');
  if (previewNote) previewNote.hidden = isTauriRuntime;
  const noProfiles: DeskProfileSummary[] = [];
  let paletteKey = '';

  return (settings) => {
    const preset = BUILTIN_PRESETS.find(({ presetId }) => presetId === settings.activePreset);
    skin.textContent = preset ? translate(preset.presetId) : translate('customSkin');
    camera.textContent = translate(getCameraPresetSpec(settings.cameraPreset).label);
    const overrides = settings.tints?.[HEADPHONE_PART_ID];
    const colors = headphonePart(settings.slots).tintChannels.map(
      (channel) => overrides?.[channel.id] ?? channel.defaultHex,
    );
    const key = colors.join(',');
    if (key !== paletteKey) {
      paletteKey = key;
      headphones.setAttribute('aria-label', key.replaceAll(',', ' / '));
      headphones.setAttribute('role', 'img');
      headphones.replaceChildren(...colors.map((hex) => {
        const chip = document.createElement('i');
        chip.style.backgroundColor = hex;
        chip.title = hex.toUpperCase();
        return chip;
      }));
    }
    profiles = settings.deskProfiles ?? noProfiles;
    if (isTauriRuntime) renderProfiles();
  };
}
