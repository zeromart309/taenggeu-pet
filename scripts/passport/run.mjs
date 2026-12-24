import { createServer } from 'vite';
import { spawn, execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import fs from 'node:fs';
import { createLab } from './service.mjs';
import { integrate } from './plugin.mjs';
import { configuration, mailTransport, selectProvider } from './mail.mjs';
const real = process.argv.includes('--real');
const simulation = !real && !process.argv.includes('--legacy');
const qa = simulation && process.argv.includes('--qa');
const provider = real ? selectProvider(process.argv.slice(2)) : null;
const transport = real ? mailTransport(() => configuration(provider)) : null;
const cookie = real ? 'passport124mail' : 'passport124';
const host = '127.0.0.1',
  port = real ? 15125 : qa ? 15126 : 15124;
const origin = 'http://' + host + ':' + port;
const identifier = 'dev.taenggeu.passport124' + (real ? '.mail' : qa ? '.qa' : '');
const folder = join(homedir(), '.local', 'share', identifier);
fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
const api =
  simulation &&
  (await (await import('./pages.mjs')).pages(origin, qa ? ':memory:' : join(folder, 'pages.sqlite')));
const run =
  !simulation && createLab(join(folder, real ? 'real.json' : 'playground.json'), Date.now, transport);
if (real)
  console.log(
    transport.status().configured
      ? provider + ' configured, delivery untested'
      : provider + ' not configured. Run node scripts/passport/configure.mjs --' + provider,
  );
const server = await createServer({
  cacheDir: join(folder, 'vite'),
  server: { host, port, strictPort: true, cors: false, hmr: false, watch: null },
  plugins: [
    {
      name: 'local-passport',
      enforce: 'pre',
      transformIndexHtml(html) {
        if (simulation && html.includes('id="passport-dialog"')) {
          return html.replace(
            '<div id="passport-account">',
            `<details class="pass-box" id="mock-mail">
            <summary>DEV · 模拟收件箱（不外发）</summary>
            <button type="button">刷新邮件</button><div style="max-height:240px;overflow:auto;user-select:text"></div>
          </details><script type="module" src="/scripts/passport/inbox.js"></script><div id="passport-account">`,
          );
        }
        if (!real && !simulation) return html;
        return html.replace(
          '</body>',
          `<script type="module">
        if(window.__TAURI_INTERNALS__ && location.pathname==='/'){
        setTimeout(()=>window.__TAURI_INTERNALS__.invoke('open_settings'),1100)
        }
        </script></body>`,
        );
      },
      transform(src, id) {
        if (simulation) {
          if (!id.endsWith('/src/sync/client.ts')) return;
          // Keep the real client and UI. Use its memory session adapter so no
          // live keychain or configured sync host is reachable from this build.
          const source = src
            .replace("import { isTauriRuntime } from '../platform/bridge';", 'const isTauriRuntime = false;')
            .replace(/const DEFAULT_API_BASE =[\s\S]*?;/, 'const DEFAULT_API_BASE = location.origin;')
            .replace(
              'const url = new URL(apiBase);',
              "if (apiBase !== location.origin) throw Error('Local only'); const url = new URL(apiBase);",
            );
          if (
            !source.includes('const isTauriRuntime = false;') ||
            !source.includes('DEFAULT_API_BASE = location.origin;') ||
            !source.includes('Local only')
          )
            throw Error('PassportDEV client changed');
          return source;
        }
        if (id.includes('/src/') && id.endsWith('.ts')) return integrate(src, id);
      },
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          if (req.headers.host !== host + ':' + port || req.url.startsWith('/workshop.html')) {
            res.statusCode = 403;
            return res.end();
          }
          if (simulation) return req.url.startsWith('/api/') ? api(req, res) : next();
          if (!req.url.startsWith('/__passport/')) return next();
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Type', 'application/json');
          if (
            req.method !== 'POST' ||
            req.headers.origin !== origin ||
            req.headers['content-type'] !== 'application/json'
          ) {
            res.statusCode = 403;
            return res.end();
          }
          let raw = '';
          req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 1000000) req.destroy();
          });
          req.on('end', async () => {
            try {
              const { op, body } = JSON.parse(raw);
              const token = req.headers.cookie?.match(new RegExp('(?:^|; *)' + cookie + '=([a-f0-9]+)'))?.[1];
              const result = await run(op, body, token);
              if (result.token || op === 'logout') {
                res.setHeader(
                  'Set-Cookie',
                  cookie +
                    '=' +
                    (result.token ?? '') +
                    '; Path=/__passport/; HttpOnly; SameSite=Strict; Max-Age=' +
                    (result.token ? 2592000 : 0),
                );
                delete result.token;
              }
              res.end(JSON.stringify(result));
            } catch (e) {
              res.end(
                JSON.stringify({
                  error: [
                    'expired',
                    'email',
                    'otp',
                    'badCode',
                    'attempts',
                    'unconfigured',
                    'sendFailed',
                    'rate',
                  ].includes(e.message)
                    ? e.message
                    : 'invalid',
                }),
              );
            }
          });
        });
      },
    },
  ],
});
await server.listen();
console.log(origin + '/settings.html');
if (!process.argv.includes('--web')) {
  const binary = join(folder, 'PassportDEV');
  const env = {
    ...process.env,
    TAURI_CONFIG: JSON.stringify({
      identifier,
      productName: 'Taenggeu Passport DEV',
      build: { devUrl: origin },
    }),
  };
  execFileSync(
    'cargo',
    [
      'build',
      '--offline',
      '--manifest-path',
      'src-tauri/Cargo.toml',
      '--features',
      'passport-lab',
      '--bin',
      'TaenggeuPet',
    ],
    { env, stdio: 'inherit' },
  );
  fs.copyFileSync('src-tauri/target/debug/TaenggeuPet', binary);
  const pet = spawn(binary, [], { stdio: 'inherit' });
  pet.on('exit', async () => {
    await server.close();
    process.exit();
  });
  process.once('SIGINT', () => pet.kill());
  process.once('SIGTERM', () => pet.kill());
}
