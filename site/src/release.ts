interface Mirror {
  name?: string;
  label?: string;
  url?: string;
}
export interface Asset {
  name: string;
  browser_download_url?: string;
  size?: number;
  sha256?: string;
  digest?: string;
  mirrors?: (Mirror | string)[];
}
export interface Release {
  tag_name?: string;
  version?: string;
  assets?: Asset[];
  mirrors?: (Mirror | string)[];
}

export const installers = [
  { id: 'macos-dmg', suffix: '-macos-universal.dmg', label: 'dmg', pending: 'dmgPending' },
  { id: 'macos-tar', suffix: '-macos-universal.app.tar.gz', label: 'tar', pending: 'tarPending' },
  { id: 'windows-exe', suffix: '-windows-x64.exe', label: 'singleExe', pending: 'exePending' },
];
export function downloadUrl(value: unknown): string | undefined {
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

async function getRelease(path: string): Promise<Release> {
  const response = await fetch(path);
  if (!response.ok) throw new Error('Release unavailable');
  const release: Release = await response.json();
  if (typeof (release?.tag_name ?? release?.version) !== 'string') {
    throw new Error('Invalid release metadata');
  }
  return release;
}

export async function latestRelease() {
  const bundled = await getRelease('/releases/latest.json').catch(() => undefined);
  return bundled ?? await getRelease('/api/latest').catch(() => undefined);
}

export function installerAsset(installer: typeof installers[number], assets: Asset[]) {
  const primary = assets.find(asset => asset.name.toLowerCase().endsWith(installer.suffix));
  if (primary || installer.id !== 'windows-exe') return primary;
  return assets.find(asset => /-x64-setup\.exe$/i.test(asset.name))
    ?? assets.find(asset => /-windows-x64-portable\.zip$/i.test(asset.name));
}
