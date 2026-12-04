export function desktopPlatform(): 'macos' | 'windows' | undefined {
  const platform = navigator.platform || navigator.userAgent;
  if (/^Win|Windows/i.test(platform)) return 'windows';
  if (/Mac/i.test(platform) && navigator.maxTouchPoints < 2) return 'macos';
}
