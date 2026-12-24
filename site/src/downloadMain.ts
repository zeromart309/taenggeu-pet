import { language, t } from './i18n';
import { desktopPlatform } from './platform';
import { burstAtElement, emojiSpan } from './emojiFx';

import { downloadUrl, installerAsset, installers, latestRelease, type Asset, type Release } from './release';

const platform = desktopPlatform();
if (platform === 'windows') element('platforms').prepend(element('windows'));
let loadedRelease: Release | undefined;
const links = document.querySelectorAll<HTMLAnchorElement>('#downloads a');
for (const link of links) link.hidden = !!platform && platform !== link.dataset.platform;

function element(id: string) {
  return document.getElementById(id)!;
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

const copyButtons: { button: HTMLElement; label: string }[] = [];

function copyOnClick(button: HTMLElement, value: string, label: string) {
  let reset: number | undefined;
  const setLabel = (icon: string, key: string) => {
    button.textContent = `${icon} ${t(key)}`;
  };
  setLabel('📋', label);
  copyButtons.push({ button, label });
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
    button.dataset.copied = copied ? '1' : '';
    setLabel(copied ? '✅' : '⚠️', copied ? 'copied' : 'copyFailed');
    button.classList.remove('copied-pop');
    void (button as HTMLElement).offsetWidth;
    button.classList.add('copied-pop');
    if (copied) burstAtElement(button, ['✨', '📋', '💛'], 7);
    reset = window.setTimeout(() => {
      delete button.dataset.copied;
      setLabel('📋', label);
    }, 2200);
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
  const primary = installer.id === 'macos-dmg' || installer.id === 'windows-exe';
  if (href) {
    if (primary) {
      const os = installer.id === 'macos-dmg' ? 'macos' : 'windows';
      document.querySelector<HTMLAnchorElement>(`[data-platform="${os}"]`)!.href = href;
    }
    const link = document.createElement('a');
    link.className = primary ? 'pill primary' : 'pill';
    link.href = href;
    link.append(emojiSpan(primary ? '⬇️' : '↗️'), document.createTextNode(t('download')));
    link.setAttribute('aria-label', t('downloadAsset', { asset: label }));
    details.append(link);
    if (typeof asset?.size === 'number' && Number.isFinite(asset.size) && asset.size > 0) {
      const size = document.createElement('span');
      size.className = 'asset-size';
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

export function renderDownloads() {
  for (const link of links) {
    const platform = link.dataset.platform === 'macos' ? 'macOS' : 'Windows';
    const icon = link.dataset.platform === 'macos' ? '🍎' : '🪟';
    const text = document.createElement('span');
    text.textContent = t('downloadPlatform', { platform });
    link.replaceChildren(emojiSpan(icon, 'emoji dl-emoji'), text);
  }
  for (const { button, label } of copyButtons) {
    if (!button.dataset.copied) button.textContent = `📋 ${t(label)}`;
  }
  const release = loadedRelease ?? {};
  const assets = Array.isArray(release.assets)
    ? release.assets.filter((asset) => typeof asset?.name === 'string') : [];
  const version = release.tag_name || release.version;
  element('release-version').textContent = version
    ? (version.startsWith('v') ? version : `v${version}`)
    : t(loadedRelease ? 'releaseUnavailable' : 'loadingRelease');
  element('checksums').replaceChildren();
  for (const installer of installers) {
    const asset = installerAsset(installer, assets);
    if (installer.id === 'windows-exe') {
      const current = asset?.name.toLowerCase().endsWith(installer.suffix);
      element('windows-help').hidden = !current;
      if (asset && !current) {
        renderAsset({ ...installer, label: /zip$/i.test(asset.name) ? 'portable' : 'exe' }, asset);
        continue;
      }
    }
    renderAsset(installer, asset);
  }
  renderMirrors(release, assets);
  const info = element('quick-info');
  const sizes = Array.from(links).filter(link => !link.hidden).map(link => {
    const os = link.dataset.platform!;
    const size = element(os).querySelector('.asset-size')?.textContent;
    if (!size) return '';
    return platform ? size : (os === 'macos' ? 'macOS ' : 'Windows ') + size;
  });
  info.textContent = [element('release-version').textContent, ...sizes].filter(Boolean).join(' · ');
}

const initialAnchor = location.hash;
void latestRelease().then(release => {
  loadedRelease = release ?? {};
  renderDownloads();
  // The installer sizes and mirrors change the layout after native fragment scrolling.
  if (initialAnchor === location.hash && ['#release', '#verify', '#macos', '#windows'].includes(initialAnchor)) {
    element(initialAnchor.slice(1)).scrollIntoView({ behavior: 'instant' });
  }
});
copyOnClick(element('copy-command'), element('xattr-command').textContent!, 'copyCommand');
document.querySelector('#downloads')?.addEventListener('click', event => {
  const link = (event.target as Element).closest('a');
  if (link) burstAtElement(link, ['🎉', '✨', '💛'], 10);
});

const openChecksum = () => {
  if (location.hash === '#verify') document.querySelector<HTMLDetailsElement>('#verify')!.open = true;
};
window.addEventListener('hashchange', openChecksum);
openChecksum();
