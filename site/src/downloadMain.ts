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
  assets?: Asset[];
  mirrors?: (Mirror | string)[];
}

const installers = [
  { id: 'macos-dmg', suffix: '-macos-universal.dmg', label: 'dmg', pending: 'dmgPending' },
  { id: 'macos-tar', suffix: '-macos-universal.app.tar.gz', label: 'tar', pending: 'tarPending' },
  { id: 'windows-exe', suffix: '-windows-x64.exe', label: 'singleExe', pending: 'exePending' },
];
const platform = desktopPlatform();
if (platform === 'windows') element('platforms').prepend(element('windows'));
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
    link.className = installer.id === 'macos-dmg' || installer.id === 'windows-exe' ? 'pill primary' : 'pill';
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
    const name = document.createElement('strong');
    name.textContent = label;
    checksum.append(name, code, copy);
    element('checksums').append(checksum);
  }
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
  const version = release.tag_name || release.version;
  element('release-version').textContent = version
    ? (version.startsWith('v') ? version : `v${version}`)
    : t(unavailable ? 'releaseUnavailable' : 'loadingRelease');
  element('checksums').replaceChildren();
  for (const installer of installers) {
    const asset = assets.find(({ name }) => name.toLowerCase().endsWith(installer.suffix));
    if (installer.id === 'windows-exe') {
      element('windows-help').hidden = !asset;
      if (!asset) {
        const legacy = assets.find(({ name }) => /-x64-setup\.exe$/i.test(name));
        const zip = assets.find(({ name }) => /-windows-x64-portable\.zip$/i.test(name));
        if (legacy || zip) {
          renderAsset({ ...installer, label: legacy ? 'exe' : 'portable' }, legacy ?? zip);
          continue;
        }
      }
    }
    renderAsset(installer, asset);
  }
  renderMirrors(release, assets);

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
  if (loadedRelease) renderRelease(loadedRelease.release, loadedRelease.unavailable);
});
copyOnClick(element('copy-command'), element('xattr-command').textContent!, 'copyCommand');

const header = document.querySelector<HTMLElement>('.site-header')!;
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--site-scroll-padding', `${header.offsetHeight + 12}px`);
}).observe(header);

const openChecksum = () => {
  if (location.hash === '#verify') document.querySelector<HTMLDetailsElement>('#verify')!.open = true;
};
window.addEventListener('hashchange', openChecksum);
openChecksum();
void loadRelease();
