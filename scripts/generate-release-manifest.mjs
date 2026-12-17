import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const help = `Usage: node scripts/generate-release-manifest.mjs [options]

  --version <semver>         Default: version in src-tauri/tauri.conf.json
  --dir <artifact-dir>       Scan recursively for installers (default: release-assets)
  --base-url <https-url>     Download directory or query prefix ending in = or ?
                             Without this flag, links are relative and web-only
  --mirror-base-url <url>    Optional HTTPS prefix (repeatable or comma-separated)
  --mirror-name <label>      Optional label shared by mirror links
  --release-url <https-url>  Default: https://taenggeu-pet.pages.dev/download.html
  --notes <text>             Inline release notes
  --notes-file <path>        Read UTF-8 release notes instead
  --notes-zh-file <path>     Simplified Chinese release notes
  --notes-en-file <path>     English release notes
  --macos-signature-file <path>  Signature of the final Universal update archive
  --out <path>               Default: site/public/releases/latest.json
  --write-checksums          Write a .sha256 sidecar next to each installer
  --help                     Show this help
`;

const valueFlags = new Set([
  "--version", "--dir", "--base-url", "--mirror-base-url", "--mirror-name",
  "--release-url", "--notes", "--notes-file", "--notes-zh-file", "--notes-en-file",
  "--macos-signature-file", "--out",
]);

function parseArgs(args) {
  const options = new Map();
  const mirrors = [];
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--write-checksums") {
      options.set(flag, true);
      continue;
    }
    if (!valueFlags.has(flag)) throw new Error(`Unknown option: ${flag}`);
    const value = args[++index];
    if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    if (flag === "--mirror-base-url") {
      mirrors.push(...value.split(",").map((url) => url.trim()));
      continue;
    }
    if (options.has(flag)) throw new Error(`Repeated option: ${flag}`);
    options.set(flag, value);
  }
  return { options, mirrors };
}

function httpsUrl(value, flag) {
  const authority = value.match(/^https:\/\/([^/?#]+)/)?.[1];
  if (!authority || authority.includes("@") || /[\\\s#\u0000-\u001f\u007f]/.test(value)
      || !URL.canParse(value)) {
    throw new Error(`${flag} requires an absolute HTTPS URL without credentials or a fragment`);
  }
  return value;
}

function downloadUrl(base, name) {
  const filename = encodeURIComponent(name);
  if (base.endsWith("=") && base.includes("?")) return base + filename;
  if (base.endsWith("?")) return `${base}file=${filename}`;
  if (base.includes("?")) throw new Error("Download query prefixes must end in = or ?");
  return `${base.replace(/\/+$/, "")}/${filename}`;
}

function platformFor(name) {
  if (/\.(dmg|app\.tar\.gz)$/i.test(name)) return "macos";
  if (/-windows-x64\.exe$/i.test(name)) return "windows";
}

function* installers(directory) {
  const entries = readdirSync(directory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* installers(path);
    else if (entry.isFile() && platformFor(entry.name)) yield path;
  }
}

async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function generate(args) {
  const { options, mirrors: mirrorUrls } = parseArgs(args);
  const version = (options.get("--version") ?? JSON.parse(
    readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"),
  ).version).replace(/^v/i, "");
  const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
  const parts = version.match(semver);
  if (!parts || parts.slice(1, 4).some((number) => BigInt(number) > 18446744073709551615n)
      || parts[4]?.split(".").some((id) => /^0\d+$/.test(id))) {
    throw new Error(`Invalid release version: ${version}`);
  }
  const releaseUrl = httpsUrl(
    options.get("--release-url") ?? "https://taenggeu-pet.pages.dev/download.html",
    "--release-url",
  );
  if (options.has("--notes") && options.has("--notes-file")) {
    throw new Error("Use only one of --notes and --notes-file");
  }
  const notes = options.has("--notes-file")
    ? readFileSync(options.get("--notes-file"), "utf8") : options.get("--notes") ?? "";
  const base = options.has("--base-url")
    ? httpsUrl(options.get("--base-url"), "--base-url") : "/api/download?file=";
  const usesPagesProxy = new URL(base, releaseUrl).pathname === "/api/download";
  const proxyPrefix = `TaenggeuPet-${version.split("+")[0]}-`;
  const proxyInstallers = new Set([
    `${proxyPrefix}macos-universal.dmg`,
    `${proxyPrefix}macos-universal.app.tar.gz`,
    `${proxyPrefix}windows-x64.exe`,
  ]);
  if (!options.has("--base-url")) {
    console.warn("No --base-url supplied. Relative links work on the website only. Supply an HTTPS base URL for desktop updates.");
  }
  const mirrors = mirrorUrls.map((value) => {
    const baseUrl = httpsUrl(value, "--mirror-base-url");
    return { name: options.get("--mirror-name") ?? new URL(baseUrl).hostname, baseUrl, assets: [] };
  });

  const assets = [];
  const paths = new Map();
  for (const path of installers(options.get("--dir") ?? "release-assets")) {
    const name = basename(path);
    if (platformFor(name) === "windows" && name !== `${proxyPrefix}windows-x64.exe`) {
      throw new Error(`Unexpected Windows executable: ${name}`);
    }
    if (usesPagesProxy && (!proxyInstallers.has(name) || name.length > 128)) {
      throw new Error(`Invalid installer for the Pages download route: ${name}. See docs/RELEASE.md for expected names.`);
    }
    const key = name.toLowerCase();
    if (paths.has(key)) throw new Error(`Duplicate installer filename: ${name}`);
    paths.set(key, path);
    const url = downloadUrl(base, name);
    const sha256 = await sha256File(path);
    const asset = {
      name, browser_download_url: url, sha256,
      size: statSync(path).size, platform: platformFor(name),
    };
    const assetMirrors = mirrors.map((mirror) => {
      const url = downloadUrl(mirror.baseUrl, name);
      mirror.assets.push({ ...asset, browser_download_url: url });
      return { name: mirror.name, url };
    });
    assets.push(assetMirrors.length ? { ...asset, mirrors: assetMirrors } : asset);
  }
  if (!assets.length) throw new Error("No installers found. Check --dir and the installer filenames.");

  const notesZh = options.has("--notes-zh-file")
    ? readFileSync(options.get("--notes-zh-file"), "utf8").trim() : undefined;
  const notesEn = options.has("--notes-en-file")
    ? readFileSync(options.get("--notes-en-file"), "utf8").trim() : undefined;
  let platforms;
  if (options.has("--macos-signature-file")) {
    const archive = assets.find(({ name }) => name === `${proxyPrefix}macos-universal.app.tar.gz`);
    const signature = readFileSync(options.get("--macos-signature-file"), "utf8").trim();
    if (!archive || !signature || !options.has("--base-url")) {
      throw new Error("A macOS update signature requires a Universal archive and an absolute download base URL");
    }
    const update = { url: archive.browser_download_url, signature };
    platforms = { "darwin-aarch64": update, "darwin-x86_64": update };
  }
  const exe = assets.find(({ name }) => name === `${proxyPrefix}windows-x64.exe`);
  if (exe) {
    if (!options.has("--base-url")) throw new Error("Windows updates require an absolute download base URL");
    const signature = readFileSync(`${paths.get(exe.name.toLowerCase())}.sig`, "utf8").trim();
    if (!signature) throw new Error("Missing Windows update signature");
    platforms ??= {};
    platforms["windows-x86_64"] = { url: exe.browser_download_url, signature, sha256: exe.sha256 };
  }
  const manifest = {
    version, releaseUrl, notes: notes || notesZh || notesEn || "", notesZh, notesEn, platforms,
    publishedAt: new Date().toISOString(), assets,
    ...(mirrors.length ? { mirrors } : {}),
  };
  const out = options.get("--out") ?? "site/public/releases/latest.json";
  if (options.has("--write-checksums")) {
    for (const { name, sha256 } of assets) {
      writeFileSync(`${paths.get(name.toLowerCase())}.sha256`, `${sha256}  ${name}\n`);
    }
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Wrote ${out} with ${assets.length} installer(s).`);
}

if (process.argv.includes("--help", 2)) {
  console.log(help.trimEnd());
} else {
  try {
    await generate(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
