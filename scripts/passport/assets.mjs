import { readFileSync } from 'node:fs';

export const localAssets = {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (!/^\/passport-art\/[a-z0-9-]+\.bin$/.test(path)) return new Response(null, { status: 404 });
    return new Response(readFileSync(new URL('../../site/public' + path, import.meta.url)));
  },
};
