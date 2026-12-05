import type { Language } from '../i18n';
import type { UpdateInfo } from '../platform/bridge';

type ReleaseNotes = Pick<UpdateInfo, 'notesZh' | 'notesEn' | 'notesSummary'>;

const installedVersionKey = 'taenggeu.update.installed-version';
const pendingNotesKey = 'taenggeu.update.pending-notes';
const availableNotesKey = (version: string) => `taenggeu.update.available-notes.${version}`;
const bundledNotes = import.meta.glob<string>('../../docs/releases/*.md', {
  eager: true,
  import: 'default',
  query: '?raw',
});

export function localizeReleaseNotes(notes: ReleaseNotes | undefined, language: Language): string {
  const preferred = language === 'zh-CN' ? notes?.notesZh : notes?.notesEn;
  const fallback = language === 'zh-CN' ? notes?.notesEn : notes?.notesZh;
  return preferred?.trim() || fallback?.trim() || notes?.notesSummary?.trim() || '';
}

export function observeInstalledVersion(version: string): void {
  const previous = localStorage.getItem(installedVersionKey);
  if (previous === version) return;
  if (previous) localStorage.setItem(pendingNotesKey, version);
  else localStorage.removeItem(pendingNotesKey);
  localStorage.setItem(installedVersionKey, version);
}

export function rememberAvailableRelease(info: UpdateInfo): void {
  if (!info.hasUpdate || !localizeReleaseNotes(info, 'en')) return;
  const { latestVersion, notesZh, notesEn, notesSummary } = info;
  localStorage.setItem(availableNotesKey(latestVersion), JSON.stringify({ notesZh, notesEn, notesSummary }));
}

export function pendingInstalledNotes(version: string, info: UpdateInfo | null): ReleaseNotes | undefined {
  if (localStorage.getItem(pendingNotesKey) !== version) return;
  if (info && info.currentVersion === version && info.latestVersion === version
    && !info.hasUpdate && localizeReleaseNotes(info, 'en')) return info;

  try {
    const cached = JSON.parse(localStorage.getItem(availableNotesKey(version)) ?? 'null') as ReleaseNotes | null;
    if (cached && localizeReleaseNotes(cached, 'en')) return cached;
  } catch {
    localStorage.removeItem(availableNotesKey(version));
  }

  const filename = `../../docs/releases/v${version}`;
  const notes = {
    notesZh: bundledNotes[`${filename}.zh-CN.md`],
    notesEn: bundledNotes[`${filename}.en.md`],
    notesSummary: '',
  };
  if (localizeReleaseNotes(notes, 'en')) return notes;
}

export function markInstalledNotesShown(version: string): void {
  if (localStorage.getItem(pendingNotesKey) !== version) return;
  localStorage.removeItem(pendingNotesKey);
  localStorage.removeItem(availableNotesKey(version));
}
