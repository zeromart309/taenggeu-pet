#!/usr/bin/env python3
"""Promote a verified desktop build using the existing gh and Wrangler logins."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import tomllib

SOURCE = "zeromart309/taenggeu-pet"
PUBLIC = "zeromart309/taenggeu-pet-releases"
SITE = "https://taenggeu.zeromart.cc.cd"
SYNC_ALLOWED_ORIGINS = f"{SITE},https://taenggeu-pet.pages.dev"
ROOT = Path(__file__).resolve().parent.parent
TAG = re.compile(r"v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)")
HYBRID_REQUIRED_WINDOWS_JOBS = (
    "verify",
    "build-windows",
)
HYBRID_WINDOWS_ARTIFACTS = (
    "taenggeupet-windows-x64",
)
MACOS_TARGETS = ("aarch64-apple-darwin", "x86_64-apple-darwin")


@contextmanager
def timed(label):
    start = time.monotonic()
    try:
        yield
    finally:
        print(f"[timing] {label}: {time.monotonic() - start:.2f}s", flush=True)


def run_cmd(command, *, timeout=60, **options):
    return subprocess.run(command, check=True, timeout=timeout, **options)


def capture(*command, timeout=60, **options):
    return subprocess.check_output(command, text=True, timeout=timeout, **options).strip()


def fetch(url, destination):
    run_cmd(
        ["curl", "-q", "-fsSL", "--retry", "2", "--max-time", "120", url, "-o", destination],
        timeout=150,
    )


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def is_hybrid(args):
    return bool(args.build_local_macos or args.local_macos_dir)


def macos_artifact_names(version):
    prefix = f"TaenggeuPet-{version}-macos-universal"
    dmg = f"{prefix}.dmg"
    archive = f"{prefix}.app.tar.gz"
    return (dmg, f"{dmg}.sha256", archive, f"{archive}.sha256", f"{archive}.sig")


@timed("prerequisites")
def check_prerequisites(args):
    required_bins = ["git", "gh", "node", "curl", "tar"]
    if args.build_local_macos or (not args.dry_run and args.mode in {"preview", "publish"}):
        required_bins.append("pnpm")
    if not args.dry_run and args.mode in {"preview", "publish"}:
        required_bins.append("npx")
    if args.build_local_macos:
        if sys.platform != "darwin":
            raise RuntimeError("--build-local-macos requires macOS.")
        required_bins.extend(["rustup", "cargo", "hdiutil", "lipo", "codesign", "shasum", "ditto"])
        if not Path("/usr/libexec/PlistBuddy").is_file():
            raise RuntimeError("Missing required macOS tool: /usr/libexec/PlistBuddy")

    missing_bins = [name for name in required_bins if shutil.which(name) is None]
    if missing_bins:
        raise RuntimeError(f"Missing required command(s): {', '.join(missing_bins)}")

    try:
        run_cmd(["gh", "auth", "status"], timeout=15, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError("GitHub CLI (gh) is not authenticated or timed out.") from exc

    if args.local_macos_dir is not None and not Path(args.local_macos_dir).is_dir():
        raise ValueError(f"--local-macos-dir does not exist or is not a directory: {args.local_macos_dir}")

    if args.build_local_macos:
        installed = set(capture("rustup", "target", "list", "--installed", timeout=30).splitlines())
        missing_targets = [target for target in MACOS_TARGETS if target not in installed]
        if missing_targets:
            raise RuntimeError(
                f"Missing Rust target(s): {', '.join(missing_targets)}. "
                f"Run: rustup target add {' '.join(MACOS_TARGETS)}"
            )
        if not os.environ.get("TAURI_SIGNING_PRIVATE_KEY", "").strip():
            raise RuntimeError(
                "TAURI_SIGNING_PRIVATE_KEY must be set in the environment for --build-local-macos."
            )
        p12 = os.environ.get("MACOS_SIGNING_CERT_P12_BASE64", "").strip()
        p12_pw = os.environ.get("MACOS_SIGNING_CERT_PASSWORD", "").strip()
        if bool(p12) != bool(p12_pw):
            raise RuntimeError(
                "MACOS_SIGNING_CERT_P12_BASE64 and MACOS_SIGNING_CERT_PASSWORD must be set together."
            )


def release_index():
    pages = json.loads(capture("gh", "api", "--paginate", "--slurp",
                              f"repos/{PUBLIC}/releases?per_page=100", timeout=60))
    return {r["tag_name"]: r for page in pages for r in page if TAG.fullmatch(r["tag_name"])}


@timed("GitHub release downloads")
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


@timed("site verification")
def verify_site(base, bundle, scratch):
    manifest = bundle / "latest.json"

    def verify_manifest():
        file = scratch / "latest.json"
        fetch(f"{base}/releases/latest.json?verify={time.time_ns()}", file)
        if file.read_bytes() != manifest.read_bytes():
            raise ValueError(f"{base}: update manifest differs from CI.")

    def verify_page():
        page = scratch / "download.html"
        fetch(f"{base}/download?verify={time.time_ns()}", page)
        if f">{bundle.name}<" not in page.read_text():
            raise ValueError(f"{base}: download page version differs from CI.")

    entries = json.loads(manifest.read_bytes())["assets"]
    for sidecar in bundle.glob("*-windows-x64.exe.*"):
        if sidecar.suffix in {".sha256", ".sig"}:
            entries.append({"name": sidecar.name, "size": sidecar.stat().st_size, "sha256": digest(sidecar)})

    def verify(entry):
        name = entry["name"]  # Already validated by verify-release-artifacts.mjs.
        path = scratch / name
        # An edge cache hit can hide a missing deployment file. Check both
        # the actual client URL and a fresh cache key against the same artifact.
        url = f"{base}/releases/{bundle.name}/{name}"
        for target in (url, f"{url}?verify={time.time_ns()}"):
            fetch(target, path)
            if path.stat().st_size != entry["size"] or digest(path) != entry["sha256"]:
                raise ValueError(f"{base}: download verification failed for {target}.")

    with ThreadPoolExecutor(max_workers=6) as pool:
        checks = [pool.submit(verify_manifest), pool.submit(verify_page)]
        checks.extend(pool.submit(verify, entry) for entry in entries)
        for check in checks:
            check.result()
    print(f"Verified download page, manifest and {len(entries)} downloads on {base}", flush=True)


def verify_pages_config(project):
    # Wrangler reads from the archived CI source, not the publisher's checkout.
    directory = project / "site"
    if any((directory / path).exists() for path in
           ("wrangler.json", "wrangler.jsonc", ".wrangler/deploy/config.json")):
        raise ValueError("Unexpected Pages configuration override.")
    config = tomllib.loads((directory / "wrangler.toml").read_text(encoding="utf-8"))
    if (config.get("name") != "taenggeu-pet" or config.get("pages_build_output_dir") != "../dist-site"
            or config.get("vars") or set(config.get("env", {})) != {"preview", "production"}):
        raise ValueError("Expected explicit preview and production Pages configuration.")
    for env, suffix, database_id in (
        ("preview", "preview", "d82b0f15-4722-4449-aad3-d7f664720f16"),
        ("production", "prod", "05588a39-5cfa-4f22-966e-b61c44b1d64c"),
    ):
        settings = config["env"][env]
        databases = [dict(binding="DB", database_name=f"taenggeu-sync-{suffix}",
                          database_id=database_id, migrations_dir="migrations")]
        if settings.get("d1_databases") != databases or (
                env == "preview" and config.get("d1_databases") != databases):
            raise ValueError(f"Unexpected Pages D1 binding for {env}.")
        if settings.get("vars") != {"SYNC_ALLOWED_ORIGINS": SYNC_ALLOWED_ORIGINS, "ALLOW_DEV_EMAIL_ECHO": "false"}:
            raise ValueError(f"Unexpected Pages variables for {env}. Keep secrets in Pages.")


def deploy(project, site, branch):
    verify_pages_config(project)
    output = capture("npx", "--yes", "wrangler@4.171.0", "pages", "deploy", site,
                     "--project-name", "taenggeu-pet", "--branch", branch,
                     cwd=project / "site", timeout=300)
    print(output, flush=True)
    if branch != "main":
        match = re.search(r"https://[0-9a-f]+\.taenggeu-pet\.pages\.dev", output)
        if match is None:
            raise ValueError("Wrangler did not report a preview deployment URL.")
        return match.group()


@timed("source extraction")
def extract_source(temp, head_sha):
    project = temp / "source"
    project.mkdir()
    archive = temp / "source.tar"
    run_cmd(["git", "archive", "--output", archive, head_sha], timeout=60)
    run_cmd(["tar", "-xf", archive, "-C", project], timeout=60)
    return project


def verify_source_versions(project, version):
    package = json.loads((project / "package.json").read_text(encoding="utf-8"))
    tauri = json.loads((project / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    crate = tomllib.loads((project / "src-tauri/Cargo.toml").read_text(encoding="utf-8"))["package"]
    lock = tomllib.loads((project / "src-tauri/Cargo.lock").read_text(encoding="utf-8"))
    locked = [
        entry for entry in lock["package"]
        if entry["name"] == crate["name"] and "source" not in entry
    ]
    if len(locked) != 1:
        raise ValueError("Cargo.lock must contain exactly one local entry for the app crate.")
    versions = {
        "package.json": package.get("version"),
        "src-tauri/tauri.conf.json": tauri.get("version"),
        "src-tauri/Cargo.toml": crate.get("version"),
        "src-tauri/Cargo.lock": locked[0].get("version"),
    }
    if any(val != version for val in versions.values()):
        raise ValueError(f"Source versions must match {version}: {json.dumps(versions)}")
    for lang in ("zh-CN", "en"):
        notes = project / f"docs/releases/v{version}.{lang}.md"
        if not notes.is_file() or not notes.read_text(encoding="utf-8").strip():
            raise ValueError(f"Missing or empty release notes: {notes.relative_to(project)}")


def get_updater_public_key():
    key = os.environ.get("TAENGGEU_UPDATER_PUBLIC_KEY", "").strip()
    if key:
        return key
    return capture("gh", "variable", "get", "TAENGGEU_UPDATER_PUBLIC_KEY", "-R", SOURCE, timeout=30)


def verify_hybrid_run(run_data, jobs, artifacts):
    if run_data["path"].split("@")[0] != ".github/workflows/release.yml":
        raise ValueError("The specified run must be a desktop release workflow.")
    if run_data.get("status") != "completed":
        raise ValueError("The specified CI run has not completed yet.")

    jobs_by_name = {job["name"]: job for job in jobs}
    for name in HYBRID_REQUIRED_WINDOWS_JOBS:
        job = jobs_by_name.get(name)
        if not job or job.get("conclusion") != "success":
            conclusion = job.get("conclusion") if job else "missing"
            raise ValueError(f"Hybrid release requires CI job '{name}' to succeed (got: {conclusion}).")

    for required in ("Run Windows Rust tests", "Smoke Windows single EXE"):
        if not any(step.get("name") == required and step.get("conclusion") == "success"
                   for step in jobs_by_name["build-windows"].get("steps", [])):
            raise ValueError(f"Hybrid release requires successful step: {required}.")

    artifacts_by_name = {item["name"]: item for item in artifacts}
    for name in HYBRID_WINDOWS_ARTIFACTS:
        item = artifacts_by_name.get(name)
        if not item:
            raise ValueError(f"Hybrid release requires CI artifact '{name}'.")
        if item.get("expired"):
            raise ValueError(f"CI artifact '{name}' has expired.")


def collect_local_macos_artifacts(source_dir, dest_dir, version):
    source = Path(source_dir)
    if not source.is_dir():
        raise ValueError(f"Local macOS artifact directory does not exist: {source}")
    dest_dir.mkdir(parents=True, exist_ok=True)
    expected = macos_artifact_names(version)
    missing = [name for name in expected if not (source / name).is_file()]
    if missing:
        raise ValueError(f"Missing local macOS artifact(s) in {source}: {', '.join(missing)}")
    for name in expected:
        src = source / name
        if src.stat().st_size == 0:
            raise ValueError(f"Local macOS artifact is empty: {src}")
        shutil.copy2(src, dest_dir / name)

    archive = dest_dir / f"TaenggeuPet-{version}-macos-universal.app.tar.gz"
    entries = capture("tar", "-tzf", archive, timeout=60).splitlines()
    if any(re.search(r"(^|/)\._", entry) for entry in entries):
        raise ValueError(f"macOS update archive contains AppleDouble entries: {archive.name}")


def build_local_macos_artifacts(project, dest_dir, version, updater_public_key):
    dest_dir.mkdir(parents=True, exist_ok=True)
    target_dir = Path(os.environ.get("CARGO_TARGET_DIR") or (ROOT / "src-tauri" / "target"))
    build_env = {
        **os.environ,
        "APPLE_SIGNING_IDENTITY": "-",
        "TAENGGEU_UPDATER_PUBLIC_KEY": updater_public_key,
        "CARGO_TARGET_DIR": str(target_dir),
    }
    print(f"Building macOS Universal app for v{version}...", flush=True)
    run_cmd(["pnpm", "install", "--frozen-lockfile"], cwd=project, timeout=300)
    run_cmd(
        ["pnpm", "tauri", "build", "--target", "universal-apple-darwin", "--bundles", "app", "--", "--locked"],
        cwd=project,
        env=build_env,
        timeout=1800,
    )

    bundle = target_dir / "universal-apple-darwin" / "release" / "bundle" / "macos"
    app = bundle / "TaenggeuPet.app"
    executable = capture("/usr/libexec/PlistBuddy", "-c", "Print :CFBundleExecutable",
                         app / "Contents/Info.plist", timeout=30)
    binary = app / "Contents/MacOS" / executable
    archs = capture("lipo", "-archs", binary, timeout=30).split()
    if "arm64" not in archs or "x86_64" not in archs:
        raise ValueError(f"Expected a Universal executable (arm64 + x86_64), found: {' '.join(archs)}")

    codesign_script = project / "scripts/macos-codesign.sh"
    run_cmd([codesign_script, "sign", app], cwd=project, timeout=300)
    requirement = capture(codesign_script, "requirement", app, cwd=project, timeout=30)

    prefix = f"TaenggeuPet-{version}-macos-universal"
    dmg = dest_dir / f"{prefix}.dmg"
    archive = dest_dir / f"{prefix}.app.tar.gz"
    with tempfile.TemporaryDirectory(prefix="taenggeu-dmg-") as stage_dir:
        staging = Path(stage_dir)
        run_cmd(["ditto", app, staging / "TaenggeuPet.app"], timeout=120)
        (staging / "Applications").symlink_to("/Applications")
        run_cmd(["hdiutil", "create", "-volname", "TaenggeuPet", "-srcfolder", staging,
                 "-format", "UDZO", dmg], timeout=300)

    tar_env = {**os.environ, "COPYFILE_DISABLE": "1"}
    run_cmd(["tar", "-czf", archive, "-C", bundle, "TaenggeuPet.app"], env=tar_env, timeout=300)
    entries = capture("tar", "-tzf", archive, timeout=60).splitlines()
    if any(re.search(r"(^|/)\._", entry) for entry in entries):
        raise ValueError(f"macOS update archive contains AppleDouble entries: {archive.name}")

    run_cmd([codesign_script, "verify-artifact", dmg, requirement], cwd=project, timeout=300)
    run_cmd([codesign_script, "verify-artifact", archive, requirement], cwd=project, timeout=300)

    for asset in (dmg, archive):
        asset.with_name(f"{asset.name}.sha256").write_text(
            f"{digest(asset)}  {asset.name}\n", encoding="ascii"
        )

    run_cmd(
        ["pnpm", "tauri", "signer", "sign", "--app-version", version, archive],
        cwd=project,
        env=os.environ,
        timeout=120,
    )
    sig = archive.with_name(f"{archive.name}.sig")
    if not sig.is_file() or sig.stat().st_size == 0:
        raise ValueError(f"Missing or empty macOS update signature: {sig}")

    if updater_public_key.strip().encode("utf-8") not in binary.read_bytes():
        raise ValueError("The macOS executable does not contain the configured updater public key.")
    print(f"Built, signed, and verified local macOS artifacts in {dest_dir}", flush=True)


def assemble_hybrid_artifact(args, artifact, project, updater_public_key):
    version = args.tag[1:]
    verify_source_versions(project, version)

    def download(name):
        run_cmd(
            ["gh", "run", "download", str(args.run), "-R", SOURCE, "-n", name, "-D", artifact / name],
            timeout=300,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        downloads = [pool.submit(download, name) for name in HYBRID_WINDOWS_ARTIFACTS]
        macos_dir = artifact / "taenggeupet-macos-universal"
        if args.local_macos_dir:
            collect_local_macos_artifacts(args.local_macos_dir, macos_dir, version)
        else:
            build_local_macos_artifacts(project, macos_dir, version, updater_public_key)
        for future in downloads:
            future.result()

    manifest = artifact / "latest.json"
    github_release = f"https://github.com/{PUBLIC}/releases/download/{args.tag}/"
    signature = macos_dir / f"TaenggeuPet-{version}-macos-universal.app.tar.gz.sig"
    run_cmd(
        [
            "node", ROOT / "scripts/generate-release-manifest.mjs",
            "--version", version,
            "--dir", artifact,
            "--out", manifest,
            "--base-url", f"{SITE}/releases/{args.tag}/",
            "--release-url", f"{SITE}/download",
            "--macos-signature-file", signature,
            "--notes-zh-file", project / f"docs/releases/{args.tag}.zh-CN.md",
            "--notes-en-file", project / f"docs/releases/{args.tag}.en.md",
            "--mirror-base-url", github_release,
            "--mirror-base-url", f"https://ghfast.top/{github_release}",
        ],
        timeout=120,
    )
    return manifest


def sync_draft(tag, bundle, release):
    if not release["draft"] or release["prerelease"]:
        raise ValueError("Another publisher changed the release. Run publication again.")

    def checksum(path):
        return path.name, f"sha256:{digest(path)}"

    with timed("draft SHA-256"), ThreadPoolExecutor(max_workers=4) as pool:
        checksums = dict(pool.map(checksum, bundle.iterdir()))
    uploaded = {asset["name"]: asset["digest"] for asset in release["assets"]}
    if any(name not in checksums or checksums[name] != sha for name, sha in uploaded.items()):
        raise ValueError("Existing draft attachments differ from CI.")
    missing = checksums.keys() - uploaded.keys()
    if missing:
        # Keep gh's multi-file uploader and a single timeout for the whole batch.
        with timed(f"GitHub upload ({len(missing)} files)"):
            run_cmd(["gh", "release", "upload", tag, *[bundle / name for name in sorted(missing)],
                     "-R", PUBLIC], timeout=300)
    fresh = release_index()[tag]
    if (not fresh["draft"] or fresh["prerelease"] or fresh["id"] != release["id"]
            or {a["name"]: a["digest"] for a in fresh["assets"]} != checksums):
        raise ValueError("Draft attachments failed verification before publication.")


def prepare_site(project, published, tag, pnpm_installed):
    site = project / "dist-site"
    # Vite clears dist-site. Download to separate directories until the build finishes.
    history = project.parent / "history"
    with ThreadPoolExecutor(max_workers=2) as pool:
        downloads = {prior: pool.submit(public_files, release, history / prior)
                     for prior, release in published.items() if prior != tag}
        with timed("site build"):
            if not pnpm_installed:
                run_cmd(["pnpm", "install", "--frozen-lockfile"], cwd=project, timeout=300)
            run_cmd(["pnpm", "build:site"], cwd=project, timeout=300)
        for prior, future in downloads.items():
            future.result()
            target = site / "releases" / prior
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists():
                shutil.copytree(history / prior, target, dirs_exist_ok=True)
            else:
                (history / prior).rename(target)
    return site


def publish(args, temp):
    tag = args.tag
    hybrid = is_hybrid(args)
    run = json.loads(capture("gh", "api", f"repos/{SOURCE}/actions/runs/{args.run}", timeout=30))
    if hybrid:
        jobs = json.loads(capture("gh", "api", "--paginate", "--slurp",
                                  f"repos/{SOURCE}/actions/runs/{args.run}/jobs?per_page=100", timeout=60))
        all_jobs = [job for page in jobs for job in page.get("jobs", [])]
        artifacts = json.loads(capture("gh", "api", "--paginate", "--slurp",
                                       f"repos/{SOURCE}/actions/runs/{args.run}/artifacts?per_page=100", timeout=60))
        all_artifacts = [item for page in artifacts for item in page.get("artifacts", [])]
        verify_hybrid_run(run, all_jobs, all_artifacts)
    else:
        if run["conclusion"] != "success" or run["path"].split("@")[0] != ".github/workflows/release.yml":
            raise ValueError("The specified run must be a successful desktop release workflow.")

    ref = f"refs/tags/{tag}"
    if args.candidate_branch:
        if (not args.dry_run or args.mode != "preview" or hybrid
                or run["event"] != "workflow_dispatch" or run["head_branch"] != args.candidate_branch):
            raise ValueError("Candidate checks require a manual full CI run on the specified branch and preview --dry-run.")
        ref = f"refs/heads/{args.candidate_branch}"
    run_cmd(["git", "fetch", "--no-tags", "origin", ref], timeout=120)
    if run["head_sha"] != capture("git", "rev-parse", "FETCH_HEAD^{commit}", timeout=30):
        raise ValueError("The CI run does not build the commit pointed to by the requested source ref.")

    updater_public_key = get_updater_public_key()
    artifact = temp / "artifact"
    project = None
    pnpm_installed = False

    with timed("artifact download and assembly"):
        if hybrid:
            project = extract_source(temp, run["head_sha"])
            manifest = assemble_hybrid_artifact(args, artifact, project, updater_public_key)
            pnpm_installed = bool(args.build_local_macos)
        else:
            run_cmd(["gh", "run", "download", str(args.run), "-R", SOURCE, "-n",
                     "taenggeupet-verified-release", "-D", artifact], timeout=300)
            manifest = artifact / "latest.json"

    with timed("artifact verification"):
        run_cmd(
            ["node", ROOT / "scripts/verify-release-artifacts.mjs", "--version", tag[1:],
             "--dir", artifact, "--manifest", manifest],
            env={**os.environ, "TAENGGEU_UPDATER_PUBLIC_KEY": updater_public_key},
            timeout=120,
        )
    before = temp / "production-before.json"
    with timed("production and GitHub preflight"), ThreadPoolExecutor(max_workers=2) as pool:
        index = pool.submit(release_index)
        fetch(f"{SITE}/releases/latest.json?verify={time.time_ns()}", before)
        releases = index.result()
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

    if project is None:
        project = extract_source(temp, run["head_sha"])
    notes = temp / "release-notes.md"
    notes.write_text("\n\n".join(
        f"## {title}\n\n" + (project / f"docs/releases/{tag}.{lang}.md").read_text()
        for title, lang in [("简体中文", "zh-CN"), ("English", "en")]
    ))

    verify_pages_config(project)
    if args.dry_run:
        files = sorted(path.name for path in bundle.iterdir())
        print(
            f"Dry-run succeeded for {tag} (run {args.run}, mode={args.mode}, hybrid={hybrid}): "
            f"{len(files)} bundle files verified ({', '.join(files)}).",
            flush=True,
        )
        return

    with timed("site and historical downloads"):
        site = prepare_site(project, published, tag, pnpm_installed)
    shutil.copytree(bundle, site / "releases" / tag)
    shutil.copy2(manifest, site / "releases/latest.json")
    with timed("Pages preview"):
        preview = deploy(project, site, f"release-{tag}-run-{args.run}")
    verify_site(preview, bundle, temp)
    if args.mode == "preview":
        return

    fresh = temp / "production-preflight.json"
    fetch(f"{SITE}/releases/latest.json?verify={time.time_ns()}", fresh)
    if before.read_bytes() != fresh.read_bytes():
        raise ValueError("Production changed during staging. Run publication again.")
    if tag not in published:
        if tag not in releases:
            run_cmd(["gh", "release", "create", tag, "-R", PUBLIC, "--draft",
                     "--title", f"泰蛋 {tag}", "--notes-file", notes], timeout=120)
        with timed("draft checksums, upload and verification"):
            sync_draft(tag, bundle, release_index()[tag])
        run_cmd(["gh", "release", "edit", tag, "-R", PUBLIC, "--draft=false",
                 "--latest", "--notes-file", notes], timeout=120)
        release = json.loads(capture("gh", "api", f"repos/{PUBLIC}/releases/tags/{tag}", timeout=60))
        public_files(release, temp / "github", bundle)
    fetch(f"{SITE}/releases/latest.json?verify={time.time_ns()}", fresh)
    if before.read_bytes() != fresh.read_bytes():
        raise ValueError("Production changed before deployment. Run publication again.")
    with timed("Pages production"):
        deploy(project, site, "main")
    verify_site(SITE, bundle, temp)


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("run", type=int, help="GitHub Actions run ID")
    parser.add_argument("--mode", choices=["verify", "preview", "publish"], default="verify")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Assemble and verify the release bundle without deploying Pages or mutating GitHub Releases",
    )
    parser.add_argument("--candidate-branch", help="Check a branch before tagging (full CI preview dry-run only)")
    hybrid_group = parser.add_mutually_exclusive_group()
    hybrid_group.add_argument(
        "--build-local-macos",
        action="store_true",
        help="Build and sign macOS Universal artifacts locally and merge with CI Windows artifacts",
    )
    hybrid_group.add_argument(
        "--local-macos-dir",
        help="Directory containing pre-built & signed macOS Universal artifacts to merge with CI Windows artifacts",
    )
    args = parser.parse_args(argv)
    if not TAG.fullmatch(args.tag):
        parser.error("tag must be a stable vMAJOR.MINOR.PATCH version")
    if args.dry_run and args.mode == "verify":
        parser.error("--dry-run only applies to --mode preview or --mode publish")
    if args.candidate_branch is not None and (
        not re.fullmatch(r"candidate/v[0-9]+[.][0-9]+[.][0-9]+-[a-z0-9-]+", args.candidate_branch)
        or not args.candidate_branch.startswith(f"candidate/{args.tag}-")
        or not args.dry_run or args.mode != "preview" or is_hybrid(args)
    ):
        parser.error("Use candidate/vX.Y.Z-name with full CI --mode preview --dry-run only")
    return args


@timed("total")
def main():
    args = parse_args()
    check_prerequisites(args)
    os.chdir(ROOT)
    # Serialize publishers sharing this machine while leaving preview and read-only audit available.
    lock_dir = Path.home() / ".cache" / "taenggeu-pet"
    lock_dir.mkdir(parents=True, exist_ok=True)
    with (lock_dir / "publish.lock").open("a") as lock:
        if args.mode == "publish" and not args.dry_run:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix="taenggeu-release-") as work:
            publish(args, Path(work))


if __name__ == "__main__":
    main()
