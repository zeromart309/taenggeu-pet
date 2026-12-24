import './home.css';
import { initSiteLanguage, t } from './i18n';
import { desktopPlatform } from './platform';
import { downloadUrl, installerAsset, installers, latestRelease } from './release';

const platform = desktopPlatform();
const links = document.querySelectorAll<HTMLAnchorElement>('#downloads a');
for (const link of links) link.hidden = !!platform && platform !== link.id;

initSiteLanguage(() => {
  for (const link of links) {
    const asset = link.id === 'macos' ? 'macOS' : 'Windows';
    link.querySelector('span')!.textContent = t('downloadPlatform', { platform: asset });
  }
});

// Keep the platform-specific install page as a fallback until a usable URL is available.
void latestRelease().then(release => {
  if (!Array.isArray(release?.assets)) return;
  const assets = release.assets.filter(asset => typeof asset?.name === 'string');
  for (const link of links) {
    const id = link.id === 'macos' ? 'macos-dmg' : 'windows-exe';
    const installer = installers.find(item => item.id === id)!;
    const url = downloadUrl(installerAsset(installer, assets)?.browser_download_url);
    if (url) link.href = url;
  }
});
