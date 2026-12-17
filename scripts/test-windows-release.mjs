import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onRequestGet } from '../site/functions/api/download.js';

const dir = mkdtempSync(join(tmpdir(), 'tg-release-'));
const version = '0.7.0';
const prefix = join(dir, `TaenggeuPet-${version}-`);
const exe = prefix + 'windows-x64.exe';
const mac = prefix + 'macos-universal.app.tar.gz';
const manifest = join(dir, 'latest.json');
const env = { ...process.env };
function run(args, failure) {
  const result = spawnSync(process.execPath, args, { env, encoding: 'utf8' });
  if (failure) {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, failure);
  } else assert.equal(result.status, 0, result.stderr);
}
try {
  const key = join(dir, 'test.key');
  const signer = ['node_modules/@tauri-apps/cli/tauri.js', 'signer'];
  run([...signer, 'generate', '--ci', '-p', 'test-only', '-w', key]);
  env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(key, 'utf8').trim();
  env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = 'test-only';
  env.TAENGGEU_UPDATER_PUBLIC_KEY = readFileSync(key + '.pub', 'utf8').trim();
  const header = Buffer.alloc(128);
  header.write('MZ');
  header.writeUInt32LE(64, 60);
  header.write('PE', 64);
  header.writeUInt16LE(0x8664, 68);
  header.writeUInt16LE(2, 86);
  header.writeUInt16LE(0x20b, 88);
  const fixture = Buffer.concat([header, Buffer.from(env.TAENGGEU_UPDATER_PUBLIC_KEY)]);
  for (const file of [exe, mac]) {
    writeFileSync(file, file === exe ? fixture : 'archive');
    run([...signer, 'sign', '--app-version', version, file]);
    if (file === exe) {
      run(['scripts/generate-release-manifest.mjs', '--version', version, '--dir', dir, '--out', manifest,
        '--base-url', 'https://example.invalid/', '--write-checksums']);
      run(['scripts/verify-release-artifacts.mjs', '--windows-only', '--version', version, '--dir', dir, '--manifest', manifest]);
    }
  }
  writeFileSync(prefix + 'macos-universal.dmg', 'dmg');
  const options = ['--version', version, '--dir', dir];
  const generate = ['scripts/generate-release-manifest.mjs', ...options, '--out', manifest,
    '--macos-signature-file', mac + '.sig', '--base-url', 'https://example.org/api/download?file=', '--write-checksums'];
  const verify = ['scripts/verify-release-artifacts.mjs', ...options, '--manifest', manifest];
  run(generate);
  run(verify);
  const data = JSON.parse(readFileSync(manifest));
  for (const field of ['url', 'signature', 'sha256']) {
    const changed = structuredClone(data);
    changed.platforms['windows-x86_64'][field] += 'x';
    writeFileSync(manifest, JSON.stringify(changed));
    run(verify, /Manifest Windows/);
  }
  writeFileSync(prefix + 'x64-setup.exe', 'legacy');
  run(verify, /Unexpected release file/);
  rmSync(prefix + 'x64-setup.exe');
  writeFileSync(exe, 'tampered' + env.TAENGGEU_UPDATER_PUBLIC_KEY);
  run(generate);
  run(verify, /Invalid update archive signature/);
  run([...signer, 'sign', '--app-version', version, exe]);
  run(generate);
  run(verify, /Expected an x64 PE executable/);
  rmSync(exe + '.sig');
  run(generate, /ENOENT/);
  for (const [suffix, platform, status] of [
    ['windows-x64.exe', 'windows-exe', 200], ['x64-setup.exe', 'windows-exe', 200],
    ['windows-x64-portable.zip', 'windows-portable', 200], ['windows-x64.exe', 'macos-dmg', 400],
  ]) {
    const request = new Request(`https://example.org/api/download?file=TaenggeuPet-0.7.0-${suffix}&platform=${platform}`);
    const response = await onRequestGet({ request, env: { RELEASES_BUCKET: { get: () => ({ body: 'x', size: 1 }) } } });
    assert.equal(response.status, status);
  }
  console.log('Windows release contract passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
