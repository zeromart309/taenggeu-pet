import { createServer } from 'vite';
import { spawn, execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import fs from 'node:fs';
import { createLab } from './service.mjs';
import { integrate } from './plugin.mjs';
const host = '127.0.0.1',
  port = 15124;
const origin = 'http://' + host + ':' + port;
const identifier = 'dev.taenggeu.passport124';
const folder = join(homedir(), '.local', 'share', identifier);
fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
const run = createLab(join(folder, 'playground.json'));
const server = await createServer({
  cacheDir: join(folder, 'vite'),
  server: { host, port, strictPort: true, cors: false, hmr: false, watch: null },
  plugins: [
    {
      name: 'local-passport',
      enforce: 'pre',
      transform(src, id) {
        if (id.includes('/src/') && id.endsWith('.ts')) return integrate(src, id);
      },
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          if (req.headers.host !== host + ':' + port || req.url.startsWith('/workshop.html')) {
            res.statusCode = 403;
            return res.end();
          }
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
          req.on('end', () => {
            try {
              const { op, body } = JSON.parse(raw);
              const token = req.headers.cookie?.match(/(?:^|; *)passport124=([a-f0-9]+)/)?.[1];
              const result = run(op, body, token);
              if (result.token || op === 'logout') {
                res.setHeader(
                  'Set-Cookie',
                  'passport124=' +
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
                  error: ['expired', 'email', 'otp', 'badCode'].includes(e.message) ? e.message : 'invalid',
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
