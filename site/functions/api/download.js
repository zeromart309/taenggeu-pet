const installerSuffixes = {
  'macos-dmg': ['macos-universal.dmg'],
  'macos-tar': ['macos-universal.app.tar.gz'],
  'windows-exe': ['windows-x64.exe', 'x64-setup.exe'],
  'windows-portable': ['windows-x64-portable.zip'],
};
const installerName = /^TaenggeuPet-\d+\.\d+\.\d+(?:-[\da-z-]+(?:\.[\da-z-]+)*)?-(macos-universal\.dmg|macos-universal\.app\.tar\.gz|windows-x64\.exe|x64-setup\.exe|windows-x64-portable\.zip)$/i;

function error(message, status) {
  return Response.json({ error: message }, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

export async function onRequestGet({ request, env }) {
  const params = new URL(request.url).searchParams;
  const file = params.get('file') ?? '';
  const platform = params.get('platform');
  const suffix = installerName.exec(file)?.[1].toLowerCase();
  if (file.length > 128 || /[^\w.-]/.test(file) || !suffix ||
    (platform !== null && (!Object.hasOwn(installerSuffixes, platform) || !installerSuffixes[platform].includes(suffix))) ||
    params.getAll('file').length !== 1 || params.getAll('platform').length > 1) {
    return error('Invalid installer filename or platform', 400);
  }

  let object;
  try {
    object = await env.RELEASES_BUCKET?.get(file);
  } catch {
    if (!env.ASSET_BASE_URL) return error('Release storage unavailable', 503);
  }
  if (object) {
    return new Response(object.body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${file}"`,
        'Content-Length': String(object.size),
        'Cache-Control': 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        ETag: object.httpEtag,
      },
    });
  }

  if (env.ASSET_BASE_URL) {
    try {
      const base = new URL(env.ASSET_BASE_URL);
      if (base.protocol !== 'https:' || base.username || base.password ||
        base.search || base.hash || base.origin === new URL(request.url).origin) {
        return error('Invalid release storage configuration', 503);
      }
      base.pathname = `${base.pathname.replace(/\/$/, '')}/${file}`;
      return Response.redirect(base, 302);
    } catch {
      return error('Invalid release storage configuration', 503);
    }
  }

  return error('Installer unavailable', 404);
}
