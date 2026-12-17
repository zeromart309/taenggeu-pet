import { createHash, createPublicKey, verify } from "node:crypto";
import { createReadStream, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const usage = "Usage: node scripts/verify-release-artifacts.mjs --version X --dir ROOT [--windows-only] [--public-key VALUE] [--manifest FILE]";

function decodeBase64(value, label, size) {
  const bytes = Buffer.from(value, "base64");
  if (!bytes.length || bytes.toString("base64") !== value
      || (size !== undefined && bytes.length !== size)) {
    throw new Error(`Invalid base64 or length for ${label}`);
  }
  return bytes;
}

function publicKeyFrom(value) {
  const label = "updater public key";
  let text = value.trim();
  let bytes;
  if (!text.startsWith("untrusted comment: ")) {
    const decoded = decodeBase64(text, label);
    if (decoded.length === 42) bytes = decoded;
    else text = decoded.toString("utf8").trim();
  }
  if (!bytes) {
    const lines = text.split(/\r?\n/);
    if (lines.length !== 2 || !lines[0].startsWith("untrusted comment: ")) {
      throw new Error(`Invalid ${label}`);
    }
    bytes = decodeBase64(lines[1], label, 42);
  }
  if (bytes.toString("latin1", 0, 2) !== "Ed") throw new Error(`Invalid ${label} algorithm`);
  // SubjectPublicKeyInfo prefix for a raw 32-byte Ed25519 public key.
  const der = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), bytes.subarray(10)]);
  return { key: createPublicKey({ key: der, format: "der", type: "spki" }), id: bytes.subarray(2, 10) };
}

function verifySignature(value, publicKey, digest, version, windowsName) {
  const decoded = decodeBase64(value, "Tauri signature");
  const lines = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(decoded).trimEnd().split(/\r?\n/);
  const prefix = "trusted comment: ";
  if (lines.length !== 4 || !lines[0].startsWith("untrusted comment: ") || !lines[2].startsWith(prefix)) {
    throw new Error("Invalid Minisign signature format");
  }
  const packet = decodeBase64(lines[1], "Minisign signature", 74);
  const global = decodeBase64(lines[3], "Minisign trusted comment signature", 64);
  if (packet.toString("latin1", 0, 2) !== "ED") throw new Error("Expected a Blake2b-prehashed Minisign signature");
  if (!publicKey.id.equals(packet.subarray(2, 10))) throw new Error("Minisign signature key ID mismatch");
  const signature = packet.subarray(10);
  const comment = lines[2].slice(prefix.length);
  if (!verify(null, digest, publicKey.key, signature)) throw new Error("Invalid update archive signature");
  if (!verify(null, Buffer.concat([signature, Buffer.from(comment)]), publicKey.key, global)) {
    throw new Error("Invalid Minisign trusted comment signature");
  }
  if (windowsName && comment.split("\t").slice(1).join("\t") !== `file:${windowsName}\tversion:${version}`) {
    throw new Error("Windows signature must bind the release filename and version");
  }
  const versions = comment.split("\t").filter((field) => field.startsWith("version:"));
  if (versions.length !== 1 || versions[0] !== `version:${version}`) {
    throw new Error(`Minisign trusted comment must specify version:${version}`);
  }
}

function verifyWindowsExecutable(path, key) {
  const bytes = readFileSync(path);
  const offset = bytes.length >= 64 ? bytes.readUInt32LE(60) : 0;
  if (!bytes.subarray(0, 2).equals(Buffer.from("MZ")) || offset + 26 > bytes.length
      || bytes.readUInt32LE(offset) !== 0x4550 || bytes.readUInt16LE(offset + 4) !== 0x8664
      || (bytes.readUInt16LE(offset + 22) & 0x2002) !== 2 || bytes.readUInt16LE(offset + 24) !== 0x20b) {
    throw new Error("Expected an x64 PE executable");
  }
  if (!bytes.includes(key.trim())) throw new Error("Windows executable does not contain the configured updater public key");
}

function* releaseFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      yield* releaseFiles(path);
    } else if (/\.(?:dmg|app\.tar\.gz|exe)(?:\.(?:sha256|sig))?$/i.test(entry.name)
      || /^(?:TaenggeuPet-.*|.*-portable)\.zip(?:\.(?:sha256|sig))?$/i.test(entry.name)) {
      if (!entry.isFile()) throw new Error(`Expected a regular file for ${entry.name}`);
      yield [entry.name, path];
    }
  }
}

async function measure(path, needsSignature) {
  const sha256 = createHash("sha256");
  const blake2b = needsSignature ? createHash("blake2b512") : undefined;
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    sha256.update(chunk);
    blake2b?.update(chunk);
  }
  return { size, sha256: sha256.digest("hex"), digest: blake2b?.digest() };
}

function verifyManifest(path, version, assets, archive, exe) {
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  if (manifest?.version !== version) throw new Error(`Manifest version must be ${version}`);
  if (!Array.isArray(manifest.assets) || manifest.assets.length !== assets.size) {
    throw new Error(`Manifest must contain exactly ${assets.size} assets`);
  }
  const urls = new Map();
  for (const asset of manifest.assets) {
    const expected = assets.get(asset?.name);
    if (!expected || urls.has(asset.name)) throw new Error("Manifest has an unexpected or duplicate asset");
    if (asset.size !== expected.size || asset.sha256 !== expected.sha256 || asset.platform !== expected.platform) {
      throw new Error(`Manifest size, SHA-256 or platform mismatch for ${asset.name}`);
    }
    const url = asset.browser_download_url;
    const authority = typeof url === "string" && url.match(/^https:\/\/([^/?#]+)/)?.[1];
    if (!authority || authority.includes("@") || /[\\\s#\u0000-\u001f\u007f]/.test(url) || !URL.canParse(url)) {
      throw new Error(`Manifest requires an absolute HTTPS download URL for ${asset.name}`);
    }
    const download = new URL(url);
    if (download.pathname.split("/").at(-1) !== asset.name
      && !Array.from(download.searchParams.values()).includes(asset.name)) {
      throw new Error(`Manifest download URL does not identify ${asset.name}`);
    }
    urls.set(asset.name, url);
  }
  const platforms = manifest.platforms;
  const windowsOnly = !assets.has(archive);
  if (!platforms || Object.keys(platforms).length !== (windowsOnly ? 1 : 3)) {
    throw new Error("Unexpected updater platform count");
  }
  for (const platform of windowsOnly ? [] : ["darwin-aarch64", "darwin-x86_64"]) {
    const update = platforms[platform];
    if (update?.url !== urls.get(archive) || update.signature !== assets.get(archive).signature) {
      throw new Error(`Manifest updater URL or signature mismatch for ${platform}`);
    }
  }
  const windows = platforms["windows-x86_64"];
  if (windows?.url !== urls.get(exe) || windows.signature !== assets.get(exe).signature
      || windows.sha256 !== assets.get(exe).sha256) {
    throw new Error("Manifest Windows URL, signature or SHA-256 mismatch");
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      version: { type: "string" },
      dir: { type: "string" },
      "public-key": { type: "string" },
      manifest: { type: "string" },
      "windows-only": { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }

  const version = values.version?.replace(/^v/, "");
  const key = values["public-key"] ?? process.env.TAENGGEU_UPDATER_PUBLIC_KEY;
  if (!version || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-beta\.(?:0|[1-9]\d*))?$/.test(version)
    || !values.dir || !key?.trim()) {
    throw new Error(`${usage}\nProvide a release version, artifact directory and updater public key (or TAENGGEU_UPDATER_PUBLIC_KEY).`);
  }

  const prefix = `TaenggeuPet-${version}-`;
  const archive = `${prefix}macos-universal.app.tar.gz`;
  const exe = `${prefix}windows-x64.exe`;
  const assets = new Map([[exe, { platform: "windows" }]]);
  if (!values["windows-only"]) {
    assets.set(archive, { platform: "macos" });
    assets.set(`${prefix}macos-universal.dmg`, { platform: "macos" });
  }
  const required = new Set();
  for (const name of assets.keys()) {
    required.add(name);
    required.add(`${name}.sha256`);
    if (name === archive || name === exe) required.add(`${name}.sig`);
  }
  const files = new Map();
  for (const [name, path] of releaseFiles(values.dir)) {
    if (!required.has(name)) throw new Error(`Unexpected release file: ${name}`);
    if (files.has(name)) throw new Error(`Duplicate release file: ${name}`);
    files.set(name, path);
  }
  for (const name of required) {
    if (!files.has(name)) throw new Error(`Missing release file: ${name}`);
  }

  const publicKey = publicKeyFrom(key);
  for (const [name, asset] of assets) {
    const path = files.get(name);
    const { size, sha256, digest } = await measure(path, name === archive || name === exe);
    if (!size) throw new Error(`Empty release asset: ${name}`);
    const checksumPath = `${path}.sha256`;
    if (files.get(`${name}.sha256`) !== checksumPath) throw new Error(`SHA-256 sidecar must accompany ${name}`);
    const checksum = readFileSync(checksumPath, "utf8").trim().match(/^([a-f\d]{64}) [ *](.+)$/i);
    if (!checksum || checksum[2] !== name || checksum[1].toLowerCase() !== sha256) {
      throw new Error(`SHA-256 sidecar mismatch for ${name}`);
    }
    if (digest) {
      if (files.get(`${name}.sig`) !== `${path}.sig`) throw new Error(`Signature must accompany ${name}`);
      asset.signature = readFileSync(`${path}.sig`, "utf8").trim();
      verifySignature(asset.signature, publicKey, digest, version, name === exe ? exe : undefined);
      if (name === exe) verifyWindowsExecutable(path, key);
    }
    Object.assign(asset, { size, sha256 });
  }

  if (values.manifest !== undefined) verifyManifest(values.manifest, version, assets, archive, exe);
  console.log(`Verified ${assets.size} release assets for ${version}${values.manifest ? " and their manifest" : ""}.`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
