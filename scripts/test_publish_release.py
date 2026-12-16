#!/usr/bin/env python3
"""Unit tests for scripts/publish-release.py hybrid release path."""
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import tarfile
import tempfile
import unittest
from unittest import mock

SCRIPT_PATH = Path(__file__).resolve().parent / "publish-release.py"
SPEC = importlib.util.spec_from_file_location("publish_release", SCRIPT_PATH)
publish_release = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(publish_release)


def make_tar_gz(path: Path, entries: dict[str, bytes]):
    with tarfile.open(path, "w:gz") as tar:
        for name, data in entries.items():
            info = tarfile.TarInfo(name=name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))


class ParseArgsTests(unittest.TestCase):
    def test_default_full_ci_mode(self):
        args = publish_release.parse_args(["v0.4.1", "49124651010"])
        self.assertEqual(args.tag, "v0.4.1")
        self.assertEqual(args.run, 49124651010)
        self.assertEqual(args.mode, "verify")
        self.assertFalse(args.dry_run)
        self.assertFalse(args.build_local_macos)
        self.assertIsNone(args.local_macos_dir)
        self.assertFalse(publish_release.is_hybrid(args))

    def test_hybrid_build_local_macos_dry_run(self):
        args = publish_release.parse_args([
            "v0.4.1", "49124651010", "--build-local-macos", "--mode", "preview", "--dry-run"
        ])
        self.assertTrue(args.build_local_macos)
        self.assertTrue(args.dry_run)
        self.assertEqual(args.mode, "preview")
        self.assertTrue(publish_release.is_hybrid(args))

    def test_hybrid_local_macos_dir(self):
        args = publish_release.parse_args([
            "v0.4.1", "49124651010", "--local-macos-dir", "/tmp/macos", "--mode", "publish"
        ])
        self.assertEqual(args.local_macos_dir, "/tmp/macos")
        self.assertEqual(args.mode, "publish")
        self.assertTrue(publish_release.is_hybrid(args))

    def test_mutually_exclusive_hybrid_flags(self):
        with self.assertRaises(SystemExit):
            publish_release.parse_args([
                "v0.4.1", "49124651010", "--build-local-macos", "--local-macos-dir", "/tmp/macos"
            ])

    def test_dry_run_rejected_with_verify_mode(self):
        with self.assertRaises(SystemExit):
            publish_release.parse_args(["v0.4.1", "49124651010", "--mode", "verify", "--dry-run"])

    def test_invalid_tag_rejected(self):
        with self.assertRaises(SystemExit):
            publish_release.parse_args(["0.4.1", "49124651010"])


class VerifyHybridRunTests(unittest.TestCase):
    def setUp(self):
        self.run_data = {
            "path": ".github/workflows/release.yml@refs/tags/v0.4.1",
            "status": "completed",
            "conclusion": "failure",
        }
        self.jobs = [
            {"name": "verify", "conclusion": "success"},
            {"name": "test-windows", "conclusion": "success"},
            {"name": "build-windows", "conclusion": "success"},
            {"name": "smoke-windows-installer", "conclusion": "success"},
            {"name": "test-macos", "conclusion": "success"},
            {"name": "build-macos", "conclusion": "cancelled"},
            {"name": "validate-release", "conclusion": "skipped"},
        ]
        self.artifacts = [
            {"name": "taenggeupet-windows-x64", "expired": False},
            {"name": "taenggeupet-windows-x64-portable", "expired": False},
        ]

    def test_accepts_cancelled_macos_run_with_windows_success(self):
        publish_release.verify_hybrid_run(self.run_data, self.jobs, self.artifacts)

    def test_rejects_in_progress_run(self):
        self.run_data["status"] = "in_progress"
        with self.assertRaisesRegex(ValueError, "not completed"):
            publish_release.verify_hybrid_run(self.run_data, self.jobs, self.artifacts)

    def test_rejects_wrong_workflow(self):
        self.run_data["path"] = ".github/workflows/ci.yml"
        with self.assertRaisesRegex(ValueError, "desktop release workflow"):
            publish_release.verify_hybrid_run(self.run_data, self.jobs, self.artifacts)

    def test_rejects_failed_windows_job(self):
        self.jobs[2]["conclusion"] = "failure"
        with self.assertRaisesRegex(ValueError, "build-windows"):
            publish_release.verify_hybrid_run(self.run_data, self.jobs, self.artifacts)

    def test_rejects_expired_windows_artifact(self):
        self.artifacts[1]["expired"] = True
        with self.assertRaisesRegex(ValueError, "expired"):
            publish_release.verify_hybrid_run(self.run_data, self.jobs, self.artifacts)


class CollectLocalMacosTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="taenggeu-test-"))
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))
        self.src = self.tmp / "src"
        self.dst = self.tmp / "dst"
        self.src.mkdir()
        self.version = "0.4.1"

    def _populate_valid(self):
        prefix = f"TaenggeuPet-{self.version}-macos-universal"
        (self.src / f"{prefix}.dmg").write_bytes(b"dmg-bytes")
        (self.src / f"{prefix}.dmg.sha256").write_text(f"{'0'*64}  {prefix}.dmg\n")
        make_tar_gz(self.src / f"{prefix}.app.tar.gz", {"TaenggeuPet.app/Contents/Info.plist": b"plist"})
        (self.src / f"{prefix}.app.tar.gz.sha256").write_text(f"{'0'*64}  {prefix}.app.tar.gz\n")
        (self.src / f"{prefix}.app.tar.gz.sig").write_text("c2ln\n")

    def test_collects_valid_artifacts(self):
        self._populate_valid()
        publish_release.collect_local_macos_artifacts(self.src, self.dst, self.version)
        for name in publish_release.macos_artifact_names(self.version):
            self.assertTrue((self.dst / name).is_file())

    def test_rejects_missing_signature(self):
        self._populate_valid()
        (self.src / f"TaenggeuPet-{self.version}-macos-universal.app.tar.gz.sig").unlink()
        with self.assertRaisesRegex(ValueError, "Missing local macOS artifact"):
            publish_release.collect_local_macos_artifacts(self.src, self.dst, self.version)

    def test_rejects_empty_file(self):
        self._populate_valid()
        (self.src / f"TaenggeuPet-{self.version}-macos-universal.dmg").write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "empty"):
            publish_release.collect_local_macos_artifacts(self.src, self.dst, self.version)

    def test_rejects_appledouble_entries(self):
        self._populate_valid()
        make_tar_gz(
            self.src / f"TaenggeuPet-{self.version}-macos-universal.app.tar.gz",
            {"TaenggeuPet.app/Contents/Info.plist": b"plist", "._TaenggeuPet.app": b"junk"},
        )
        with self.assertRaisesRegex(ValueError, "AppleDouble"):
            publish_release.collect_local_macos_artifacts(self.src, self.dst, self.version)


class SourceVersionAndPrereqTests(unittest.TestCase):
    def test_verify_source_versions_on_repo_root(self):
        tauri = json.loads((publish_release.ROOT / "src-tauri/tauri.conf.json").read_text())
        publish_release.verify_source_versions(publish_release.ROOT, tauri["version"])

    def test_verify_source_versions_mismatch(self):
        with self.assertRaisesRegex(ValueError, "Source versions must match"):
            publish_release.verify_source_versions(publish_release.ROOT, "9.9.9")

    def test_check_prerequisites_requires_signing_key_for_local_build(self):
        args = publish_release.parse_args(["v0.4.1", "49124651010", "--build-local-macos", "--mode", "preview", "--dry-run"])
        env = {k: v for k, v in os.environ.items() if k != "TAURI_SIGNING_PRIVATE_KEY"}
        with mock.patch.dict(os.environ, env, clear=True), \
             mock.patch.object(publish_release, "run_cmd"), \
             mock.patch.object(publish_release, "capture", return_value="aarch64-apple-darwin\nx86_64-apple-darwin"):
            with self.assertRaisesRegex(RuntimeError, "TAURI_SIGNING_PRIVATE_KEY"):
                publish_release.check_prerequisites(args)

    def test_check_prerequisites_rejects_partial_p12_env(self):
        args = publish_release.parse_args(["v0.4.1", "49124651010", "--build-local-macos", "--mode", "preview", "--dry-run"])
        env = {**os.environ, "TAURI_SIGNING_PRIVATE_KEY": "dummy", "MACOS_SIGNING_CERT_P12_BASE64": "abc"}
        env.pop("MACOS_SIGNING_CERT_PASSWORD", None)
        with mock.patch.dict(os.environ, env, clear=True), \
             mock.patch.object(publish_release, "run_cmd"), \
             mock.patch.object(publish_release, "capture", return_value="aarch64-apple-darwin\nx86_64-apple-darwin"):
            with self.assertRaisesRegex(RuntimeError, "MACOS_SIGNING_CERT_P12_BASE64"):
                publish_release.check_prerequisites(args)

    def test_assemble_hybrid_artifact_merges_and_generates_manifest(self):
        with tempfile.TemporaryDirectory(prefix="taenggeu-hybrid-") as tmp_dir:
            tmp = Path(tmp_dir)
            local_macos = tmp / "local-macos"
            local_macos.mkdir()
            version = json.loads((publish_release.ROOT / "package.json").read_text(encoding="utf-8"))["version"]
            prefix = f"TaenggeuPet-{version}"
            (local_macos / f"{prefix}-macos-universal.dmg").write_bytes(b"dmg-content")
            (local_macos / f"{prefix}-macos-universal.dmg.sha256").write_text(
                f"{publish_release.digest(local_macos / f'{prefix}-macos-universal.dmg')}  {prefix}-macos-universal.dmg\n"
            )
            make_tar_gz(local_macos / f"{prefix}-macos-universal.app.tar.gz", {"TaenggeuPet.app/Contents/Info.plist": b"ok"})
            (local_macos / f"{prefix}-macos-universal.app.tar.gz.sha256").write_text(
                f"{publish_release.digest(local_macos / f'{prefix}-macos-universal.app.tar.gz')}  {prefix}-macos-universal.app.tar.gz\n"
            )
            (local_macos / f"{prefix}-macos-universal.app.tar.gz.sig").write_text("dGVzdC1zaWc=\n")

            def fake_run_cmd(command, *, timeout=60, **options):
                if command[:3] == ["gh", "run", "download"]:
                    name = command[command.index("-n") + 1]
                    dest = Path(command[command.index("-D") + 1])
                    dest.mkdir(parents=True, exist_ok=True)
                    if name == "taenggeupet-windows-x64":
                        exe = dest / f"{prefix}-x64-setup.exe"
                        exe.write_bytes(b"exe-content")
                        (dest / f"{exe.name}.sha256").write_text(f"{publish_release.digest(exe)}  {exe.name}\n")
                    elif name == "taenggeupet-windows-x64-portable":
                        zip_file = dest / f"{prefix}-windows-x64-portable.zip"
                        zip_file.write_bytes(b"zip-content")
                        (dest / f"{zip_file.name}.sha256").write_text(f"{publish_release.digest(zip_file)}  {zip_file.name}\n")
                    return mock.MagicMock(returncode=0)
                return publish_release.subprocess.run(command, check=True, timeout=timeout, **options)

            args = publish_release.parse_args([
                f"v{version}", "49124651010", "--local-macos-dir", str(local_macos), "--mode", "preview", "--dry-run"
            ])
            artifact = tmp / "artifact"
            with mock.patch.object(publish_release, "run_cmd", side_effect=fake_run_cmd):
                manifest = publish_release.assemble_hybrid_artifact(args, artifact, publish_release.ROOT, "pubkey")

            data = json.loads(manifest.read_text(encoding="utf-8"))
            self.assertEqual(data["version"], version)
            self.assertEqual(len(data["assets"]), 4)
            self.assertEqual(sorted(data["platforms"].keys()), ["darwin-aarch64", "darwin-x86_64"])


if __name__ == "__main__":
    unittest.main()
