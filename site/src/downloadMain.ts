import './site.css';
import { initSiteLanguage, language, t } from './i18n';
import { desktopPlatform } from './platform';

interface Mirror {
  name?: string;
  label?: string;
  url?: string;
}
interface Asset {
  name: string;
  browser_download_url?: string;
  size?: number;
  sha256?: string;
  digest?: string;
  mirrors?: (Mirror | string)[];
}
interface Release {
  tag_name?: string;
  version?: string;
  channel?: string;
  publishedAt?: string;
  published_at?: string;
  release_date?: string;
  date?: string;
  notes?: string;
  notesZh?: string;
  notesEn?: string;
  body?: string;
  assets?: Asset[];
  mirrors?: (Mirror | string)[];
}

const installers = [
  { id: 'macos-dmg', suffix: '-macos-universal.dmg', label: 'dmg', pending: 'dmgPending' },
  { id: 'macos-tar', suffix: '-macos-universal.app.tar.gz', label: 'tar', pending: 'tarPending' },
  { id: 'windows-exe', suffix: '-x64-setup.exe', label: 'exe', pending: 'exePending' },
];
const portableInstaller = {
  id: 'windows-portable', suffix: '-windows-x64-portable.zip', label: 'portable', pending: 'exePending',
};
const platform = desktopPlatform();
let loadedRelease: { release: Release; unavailable: boolean } | undefined;

function element(id: string) {
  return document.getElementById(id)!;
}

function downloadUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value.trim(), location.origin);
    if (url.origin === location.origin && url.pathname === '/api/download' &&
      url.searchParams.get('file')) return url.href;
    if (/^https:\/\//i.test(value.trim()) && url.protocol === 'https:' &&
      !url.username && !url.password) return url.href;
  } catch {
    // Unusable or unpublished link.
  }
}

function copyFromSelection(value: string): boolean {
  const field = document.createElement('textarea');
  const focused = document.activeElement;
  field.value = value;
  field.readOnly = true;
  field.className = 'clipboard-field';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}

function copyOnClick(button: HTMLElement, value: string, label: string) {
  let reset: number | undefined;
  button.addEventListener('click', async () => {
    window.clearTimeout(reset);
    let copied = false;
    try {
      await navigator.clipboard.writeText(value);
      copied = true;
    } catch {
      copied = copyFromSelection(value);
    }
    window.clearTimeout(reset);
    button.textContent = t(copied ? 'copied' : 'copyFailed');
    reset = window.setTimeout(() => { button.textContent = t(label); }, 2200);
  });
}

function renderAsset(installer: typeof installers[number], asset?: Asset) {
  const row = element(installer.id);
  const title = document.createElement('h3');
  const label = t(installer.label);
  title.textContent = label;
  const details = document.createElement('div');
  details.className = 'asset-details';
  const href = downloadUrl(asset?.browser_download_url);
  if (href) {
    const link = document.createElement('a');
    link.className = 'pill';
    link.href = href;
    link.textContent = t('download');
    link.setAttribute('aria-label', t('downloadAsset', { asset: label }));
    details.append(link);
    if (typeof asset?.size === 'number' && Number.isFinite(asset.size) && asset.size > 0) {
      const size = document.createElement('span');
      size.textContent = new Intl.NumberFormat(language, {
        style: 'unit', unit: 'megabyte', minimumFractionDigits: 1, maximumFractionDigits: 1,
      }).format(asset.size / 1_000_000);
      details.append(size);
    }
  } else {
    const pending = document.createElement('span');
    pending.className = 'pending';
    pending.textContent = t(installer.pending);
    details.append(pending);
  }
  row.replaceChildren(title, details);
  const digest = (asset?.sha256 ?? asset?.digest)?.replace(/^sha256:/i, '');
  if (digest && /^[\da-f]{64}$/i.test(digest)) {
    const checksum = document.createElement('div');
    checksum.className = 'checksum';
    const code = document.createElement('code');
    code.textContent = digest;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'pill';
    copy.textContent = t('copySha');
    copy.setAttribute('aria-label', t('copyAssetSha', { asset: label }));
    copyOnClick(copy, digest, 'copySha');
    checksum.append(code, copy);
    row.append(checksum);
  }
  return href;
}

function renderMirrors(release: Release, assets: Asset[]) {
  const list = element('mirrors');
  list.replaceChildren();
  const sources: { mirrors?: Release['mirrors']; name?: string }[] = [release, ...assets];
  for (const { mirrors, name } of sources) {
    if (!Array.isArray(mirrors)) continue;
    for (const mirror of mirrors) {
      const href = downloadUrl(typeof mirror === 'string' ? mirror : mirror?.url);
      if (!href) continue;
      const link = document.createElement('a');
      link.href = href;
      link.textContent = (typeof mirror === 'string' ? undefined : mirror.name ?? mirror.label) || new URL(href).hostname;
      const item = document.createElement('li');
      item.append(link);
      if (name) item.append(` · ${name}`);
      list.append(item);
    }
  }
  if (!list.children.length) {
    const item = document.createElement('li');
    item.textContent = t('mirrorPending');
    list.append(item);
  }
}

function renderRelease(release: Release, unavailable = false) {
  const assets = Array.isArray(release.assets)
    ? release.assets.filter((asset) => typeof asset?.name === 'string') : [];
  const version = release.tag_name || release.version || '0.1.0';
  element('release-version').textContent = version.startsWith('v') ? version : `v${version}`;
  element('release-channel').textContent = release.channel && release.channel !== '首发版'
    ? release.channel : t('firstRelease');
  const time = document.querySelector<HTMLTimeElement>('#release-date')!;
  const date = release.publishedAt ?? release.published_at ?? release.release_date ?? release.date;
  if (date && /^\d{4}-\d{2}-\d{2}/.test(date) && !Number.isNaN(Date.parse(date))) {
    time.dateTime = date;
    time.textContent = new Intl.DateTimeFormat(language, {
      dateStyle: 'medium', timeZone: 'UTC',
    }).format(new Date(date.slice(0, 10)));
    time.hidden = false;
  }
  const localizedNotes = language === 'zh-CN' ? release.notesZh : release.notesEn;
  element('release-notes').textContent = localizedNotes || release.notes || release.body ||
    t(unavailable ? 'releaseUnavailable' : 'releaseDefault');
  const urls = installers.map((installer) => renderAsset(installer,
    assets.find(({ name }) => name.toLowerCase().endsWith(installer.suffix))));
  const portable = assets.find(({ name }) => name.toLowerCase().endsWith(portableInstaller.suffix));
  element(portableInstaller.id).hidden = !portable;
  if (portable) renderAsset(portableInstaller, portable);
  renderMirrors(release, assets);

  if (!platform) return;
  const label = platform === 'macos' ? 'macOS' : 'Windows';
  const preferred = platform === 'macos' ? urls[0] ?? urls[1] : urls[2];
  const action = document.querySelector<HTMLAnchorElement>('#system-action')!;
  element('system-title').textContent = t('recommend', { platform: label });
  element('system-detail').textContent = preferred
    ? (platform === 'macos' ? t('macDetail') : 'Windows 10 / 11 · x64')
    : t('preferredPending');
  action.href = preferred ?? `#${platform}`;
  action.textContent = t(preferred ? 'downloadPlatform' : 'viewPlatform', { platform: label });
}

async function getRelease(path: string): Promise<Release> {
  const response = await fetch(path);
  if (!response.ok) throw new Error('Release unavailable');
  const release: Release = await response.json();
  if (typeof (release?.tag_name ?? release?.version) !== 'string') {
    throw new Error('Invalid release metadata');
  }
  return release;
}

async function loadRelease() {
  const bundled = await getRelease('/releases/latest.json').catch(() => undefined);
  const release = bundled ?? await getRelease('/api/latest').catch(() => undefined);
  loadedRelease = { release: release ?? {}, unavailable: !release };
  renderRelease(loadedRelease.release, loadedRelease.unavailable);
}

initSiteLanguage(() => {
  element('release-nav').textContent = t('releaseNav', { version: 'v0.1.0' });
  if (loadedRelease) renderRelease(loadedRelease.release, loadedRelease.unavailable);
});
copyOnClick(element('copy-command'), element('xattr-command').textContent!, 'copyCommand');

const header = document.querySelector<HTMLElement>('.site-header')!;
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--site-scroll-padding', `${header.offsetHeight + 12}px`);
}).observe(header);

void loadRelease();
