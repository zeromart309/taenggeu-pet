#!/usr/bin/env python3
"""Promote a verified desktop build using the existing gh and Wrangler logins."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

SOURCE = "zeromart309/taenggeu-pet"
PUBLIC = "zeromart309/taenggeu-pet-releases"
SITE = "https://taenggeu-pet.pages.dev"
ROOT = Path(__file__).resolve().parent.parent
TAG = re.compile(r"v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)")


def capture(*command, **options):
    return subprocess.check_output(command, text=True, **options).strip()


def fetch(url, destination):
    subprocess.run(["curl", "-q", "-fsSL", "--retry", "2", "--max-time", "120",
                    url, "-o", destination], check=True)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()



def release_index():
    pages = json.loads(capture("gh", "api", "--paginate", "--slurp",
                              f"repos/{PUBLIC}/releases?per_page=100"))
    return {r["tag_name"]: r for page in pages for r in page if TAG.fullmatch(r["tag_name"])}


def public_files(release, destination, expected=None):
    destination.mkdir(parents=True, exist_ok=True)
    tag = release["tag_name"]
    base = f"https://github.com/{PUBLIC}/releases/download/{tag}"
    assets = {asset["name"]: asset for asset in release["assets"]}
    if expected is not None and set(assets) != {item.name for item in expected.iterdir()}:
        raise ValueError(f"{tag}: public attachment list differs from CI.")

    def download(name):
        if not re.fullmatch(r"[A-Za-z0-9._-]+", name) or name in {".", ".."}:
            raise ValueError(f"{tag}: invalid attachment name.")
        path = destination / name
        fetch(f"{base}/{name}", path)
        sha = digest(path)
        api_digest = assets[name].get("digest")
        if (path.stat().st_size != assets[name]["size"]
                or (api_digest and api_digest != f"sha256:{sha}")
                or (expected is not None and sha != digest(expected / name))):
            raise ValueError(f"{tag}: attachment verification failed for {name}.")

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(download, assets))
    print(f"Verified public GitHub attachments for {tag}", flush=True)


def verify_site(base, bundle, scratch):
    manifest = bundle / "latest.json"
    file = scratch / "latest.json"
    fetch(f"{base}/releases/latest.json?verify={time.time_ns()}", file)
    if file.read_bytes() != manifest.read_bytes():
        raise ValueError(f"{base}: update manifest differs from CI.")
    fetch(f"{base}/download?verify={time.time_ns()}", scratch / "download.html")
    if f">{bundle.name}<" not in (scratch / "download.html").read_text():
        raise ValueError(f"{base}: download page version differs from CI.")
    entries = json.loads(manifest.read_bytes())["assets"]

    def verify(entry):
        name = entry["name"]  # Already validated by verify-release-artifacts.mjs.
        path = scratch / name
        fetch(f"{base}/releases/{bundle.name}/{name}", path)
        if path.stat().st_size != entry["size"] or digest(path) != entry["sha256"]:
            raise ValueError(f"{base}: download verification failed for {name}.")

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(verify, entries))
    print(f"Verified download page, manifest and {len(entries)} downloads on {base}", flush=True)


def deploy(project, site, branch):
    output = capture("npx", "--yes", "wrangler@4.171.0", "pages", "deploy", site,
                     "--project-name", "taenggeu-pet", "--branch", branch, cwd=project / "site")
    print(output, flush=True)
    if branch != "main":
        match = re.search(r"https://[0-9a-f]+\.taenggeu-pet\.pages\.dev", output)
        if match is None:
            raise ValueError("Wrangler did not report a preview deployment URL.")
        return match.group()


def publish(args, temp):
    tag = args.tag
    run = json.loads(capture("gh", "api", f"repos/{SOURCE}/actions/runs/{args.run}"))
    if run["conclusion"] != "success" or run["path"].split("@")[0] != ".github/workflows/release.yml":
        raise ValueError("The specified run must be a successful desktop release workflow.")
    subprocess.run(["git", "fetch", "--no-tags", "origin", f"refs/tags/{tag}"], check=True)
    if run["head_sha"] != capture("git", "rev-parse", "FETCH_HEAD^{commit}"):
        raise ValueError("The CI run does not build the commit pointed to by the source tag.")

    artifact = temp / "artifact"
    subprocess.run(["gh", "run", "download", str(args.run), "-R", SOURCE, "-n",
                    "taenggeupet-verified-release", "-D", artifact], check=True)
    manifest = artifact / "latest.json"
    subprocess.run(["node", ROOT / "scripts/verify-release-artifacts.mjs", "--version", tag[1:],
                    "--dir", artifact, "--manifest", manifest], check=True, env={
                        **os.environ, "TAENGGEU_UPDATER_PUBLIC_KEY":
                        capture("gh", "variable", "get", "TAENGGEU_UPDATER_PUBLIC_KEY", "-R", SOURCE),
                    })
    before = temp / "production-before.json"
    fetch(f"{SITE}/releases/latest.json?verify={time.time_ns()}", before)
    current = json.loads(before.read_bytes())["version"]
    if tag != f"v{current}" and tuple(map(int, tag[1:].split("."))) <= tuple(map(int, current.split("."))):
        raise ValueError("Production already serves a newer version.")
    if tag == f"v{current}" and before.read_bytes() != manifest.read_bytes():
        raise ValueError("Production serves different bytes for this version.")

    bundle = temp / tag
    bundle.mkdir()
    shutil.copy2(manifest, bundle)
    for path in artifact.rglob(f"TaenggeuPet-{tag[1:]}-*"):
        if path.is_file():
            shutil.copy2(path, bundle)

    releases = release_index()
    published = {name: r for name, r in releases.items()
                 if not r["draft"] and not r["prerelease"]}
    if tag in releases and releases[tag]["prerelease"]:
        raise ValueError("The public repository already uses this tag for a prerelease.")
    version = tuple(map(int, tag[1:].split(".")))
    if args.mode == "publish" and any(tuple(map(int, other[1:].split("."))) > version
                                      for other in published):
        raise ValueError("The public repository already serves a newer release.")
    if tag in published:
        public_files(published[tag], temp / "github", bundle)
    if args.mode == "verify" or (args.mode == "publish" and tag == f"v{current}"):
        if tag not in published or tag != f"v{current}":
            raise ValueError("This version has not completed production publication.")
        verify_site(SITE, bundle, temp)
        return

    project = temp / "source"
    project.mkdir()
    archive = temp / "source.tar"
    subprocess.run(["git", "archive", "--output", archive, run["head_sha"]], check=True)
    subprocess.run(["tar", "-xf", archive, "-C", project], check=True)
    subprocess.run(["pnpm", "install", "--frozen-lockfile"], cwd=project, check=True)
    subprocess.run(["pnpm", "build:site"], cwd=project, check=True)
    site = project / "dist-site"
    for prior, release in published.items():
        if prior != tag:
            public_files(release, site / "releases" / prior)
    shutil.copytree(bundle, site / "releases" / tag)
    shutil.copy2(manifest, site / "releases/latest.json")
    preview = deploy(project, site, f"release-{tag}-run-{args.run}")
    verify_site(preview, bundle, temp)
    if args.mode == "preview":
        return

    fresh = temp / "production-preflight.json"
    fetch(f"{SITE}/releases/latest.json?verify={time.time_ns()}", fresh)
    if before.read_bytes() != fresh.read_bytes():
        raise ValueError("Production changed during staging. Run publication again.")
    if tag not in published:
        notes = temp / "release-notes.md"
        notes.write_text("\n\n".join(
            f"## {title}\n\n" + (project / f"docs/releases/{tag}.{lang}.md").read_text()
            for title, lang in [("简体中文", "zh-CN"), ("English", "en")]
        ))
        if tag not in releases:
            subprocess.run(["gh", "release", "create", tag, "-R", PUBLIC, "--draft",
                            "--title", f"泰蛋 {tag}", "--notes-file", notes], check=True)
        release = release_index()[tag]
        if not release["draft"]:
            raise ValueError("Another publisher changed the release. Run publication again.")
        checksums = {path.name: f"sha256:{digest(path)}" for path in bundle.iterdir()}
        uploaded = {asset["name"]: asset["digest"] for asset in release["assets"]}
        if any(checksums.get(name) != sha for name, sha in uploaded.items()):
            raise ValueError("Existing draft attachments differ from CI.")
        missing = checksums.keys() - uploaded.keys()
        if missing:
            subprocess.run(["gh", "release", "upload", tag, *[bundle / name for name in sorted(missing)],
                            "-R", PUBLIC], check=True)
        release = release_index()[tag]
        if not release["draft"] or {a["name"]: a["digest"] for a in release["assets"]} != checksums:
            raise ValueError("Draft attachments failed verification before publication.")
        subprocess.run(["gh", "release", "edit", tag, "-R", PUBLIC, "--draft=false",
                        "--latest", "--notes-file", notes], check=True)
        release = json.loads(capture("gh", "api", f"repos/{PUBLIC}/releases/tags/{tag}"))
        public_files(release, temp / "github", bundle)
    fetch(f"{SITE}/releases/latest.json?verify={time.time_ns()}", fresh)
    if before.read_bytes() != fresh.read_bytes():
        raise ValueError("Production changed before deployment. Run publication again.")
    deploy(project, site, "main")
    verify_site(SITE, bundle, temp)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("run", type=int, help="GitHub Actions run ID")
    parser.add_argument("--mode", choices=["verify", "preview", "publish"], default="verify")
    args = parser.parse_args()
    if not TAG.fullmatch(args.tag):
        parser.error("tag must be a stable vMAJOR.MINOR.PATCH version")
    os.chdir(ROOT)
    # Serialize publishers sharing this machine while leaving preview and read-only audit available.
    lock_dir = Path.home() / ".cache" / "taenggeu-pet"
    lock_dir.mkdir(parents=True, exist_ok=True)
    with (lock_dir / "publish.lock").open("a") as lock:
        if args.mode == "publish":
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix="taenggeu-release-") as work:
            publish(args, Path(work))


if __name__ == "__main__":
    main()
