import './site.css';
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
  body?: string;
  assets?: Asset[];
  mirrors?: (Mirror | string)[];
}

const installers = [
  { id: 'macos-dmg', suffix: '-macos-universal.dmg', label: 'DMG 安装包', pending: '安装包即将上传 / 可先本机打包测试' },
  { id: 'macos-tar', suffix: '-macos-universal.app.tar.gz', label: 'APP.TAR.GZ 归档', pending: '归档即将上传' },
  { id: 'windows-exe', suffix: '-x64-setup.exe', label: 'EXE 安装包', pending: '即将发布 / 可从源码构建' },
];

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

function copyOnClick(button: HTMLElement, value: string) {
  const original = button.textContent;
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
    button.textContent = copied ? '已复制' : '请手动复制';
    reset = window.setTimeout(() => { button.textContent = original; }, 2200);
  });
}

function renderAsset(installer: typeof installers[number], asset?: Asset) {
  const row = element(installer.id);
  const title = document.createElement('h3');
  title.textContent = installer.label;
  const details = document.createElement('div');
  details.className = 'asset-details';
  const href = downloadUrl(asset?.browser_download_url);
  if (href) {
    const link = document.createElement('a');
    link.className = 'pill';
    link.href = href;
    link.textContent = '下载';
    link.setAttribute('aria-label', `下载 ${installer.label}`);
    details.append(link);
    if (typeof asset?.size === 'number' && Number.isFinite(asset.size) && asset.size > 0) {
      const size = document.createElement('span');
      size.textContent = `${(asset.size / 1_000_000).toFixed(1)} MB`;
      details.append(size);
    }
  } else {
    const pending = document.createElement('span');
    pending.className = 'pending';
    pending.textContent = installer.pending;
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
    copy.textContent = '复制 SHA-256';
    copy.setAttribute('aria-label', `复制 ${installer.label} 的 SHA-256`);
    copyOnClick(copy, digest);
    checksum.append(code, copy);
    row.append(checksum);
  }
  return href;
}

function renderMirrors(release: Release, assets: Asset[]) {
  const list = element('mirrors');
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
  if (list.children.length > 1) list.firstElementChild?.remove();
}

function renderRelease(release: Release, unavailable = false) {
  const assets = Array.isArray(release.assets)
    ? release.assets.filter((asset) => typeof asset?.name === 'string') : [];
  const version = release.tag_name || release.version || '0.1.0';
  element('release-version').textContent = version.startsWith('v') ? version : `v${version}`;
  element('release-channel').textContent = release.channel || '首发版';
  const time = document.querySelector<HTMLTimeElement>('#release-date')!;
  const date = release.publishedAt ?? release.published_at ?? release.release_date ?? release.date;
  if (date && /^\d{4}-\d{2}-\d{2}/.test(date) && !Number.isNaN(Date.parse(date))) {
    time.dateTime = date;
    time.textContent = date.slice(0, 10);
    time.hidden = false;
  }
  element('release-notes').textContent = release.notes || release.body ||
    (unavailable ? '暂时无法读取发布信息，请稍后刷新页面。' : 'TaenggeuPet 独立首发版');
  const urls = installers.map((installer) => renderAsset(installer,
    assets.find(({ name }) => name.toLowerCase().endsWith(installer.suffix))));
  renderMirrors(release, assets);

  const platform = desktopPlatform();
  if (!platform) return;
  const label = platform === 'macos' ? 'macOS' : 'Windows';
  const preferred = platform === 'macos' ? urls[0] ?? urls[1] : urls[2];
  const action = document.querySelector<HTMLAnchorElement>('#system-action')!;
  element('system-title').textContent = `为你的 ${label} 下载`;
  element('system-detail').textContent = preferred
    ? (platform === 'macos' ? 'macOS 13+ · Apple Silicon 和 Intel Universal' : 'Windows 10 / 11 · x64')
    : '安装包即将上传。你可以先体验在线皮肤工坊。';
  action.href = preferred ?? `#${platform}`;
  action.textContent = preferred ? `下载 ${label} 版` : `查看 ${label} 安装包`;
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
  renderRelease(release ?? {}, !release);
}

copyOnClick(element('copy-command'), element('xattr-command').textContent!);
void loadRelease();
