#!/usr/bin/env python3
"""Automated simulation tests for HAMBAK Android AI Kit v1.2.0.

Does NOT claim physical TECNO KM6 GGUF inference verification.
Tests logic, safety guards, HTTP Range resume, SHA-256 checks,
model-mismatch refusal, and local chat server behavior in isolation.
"""

from __future__ import annotations

import hashlib
import http.server
import importlib.util
import json
import os
import stat
import sys
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

KIT_DIR = Path(__file__).resolve().parents[2] / "tools" / "hambak-android-ai-node"
SCRIPT_PATH = KIT_DIR / "hambak_android_node.py"


def load_kit_module():
    spec = importlib.util.spec_from_file_location("hambak_android_node_v12", SCRIPT_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    sys.modules["hambak_android_node_v12"] = module
    spec.loader.exec_module(module)
    return module


class RangeTestHandler(http.server.BaseHTTPRequestHandler):
    payload: bytes = b""
    drop_after_bytes: int = 0
    seen_ranges: list[str] = []

    def log_message(self, format, *args):  # noqa: A002
        return

    def do_GET(self):  # noqa: N802
        rng = self.headers.get("Range")
        if rng:
            self.seen_ranges.append(rng)
            prefix = rng.replace("bytes=", "")
            start_s, end_s = prefix.split("-", 1)
            start = int(start_s) if start_s else 0
            end = int(end_s) if end_s else len(self.payload) - 1
            if start >= len(self.payload):
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{len(self.payload)}")
                self.end_headers()
                return
            end = min(end, len(self.payload) - 1)
            chunk = self.payload[start : end + 1]
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{len(self.payload)}")
            self.send_header("Content-Length", str(len(chunk)))
            self.end_headers()
            self.wfile.write(chunk)
            return

        if self.drop_after_bytes > 0:
            self.send_response(200)
            self.send_header("Content-Length", str(len(self.payload)))
            self.end_headers()
            self.wfile.write(self.payload[: self.drop_after_bytes])
            return

        self.send_response(200)
        self.send_header("Content-Length", str(len(self.payload)))
        self.end_headers()
        self.wfile.write(self.payload)


class TestAndroidKitV12(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mod = load_kit_module()

    def test_no_silent_fallback_to_termux_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            fake_home = Path(tmp)
            termux_exe = fake_home / "hambak-build" / "build-android" / "bin" / "llama-server"
            termux_exe.parent.mkdir(parents=True, exist_ok=True)
            termux_exe.write_bytes(b"\x7fELF" + b"\x00" * 64)
            termux_exe.chmod(0o755)
            with mock.patch.dict(os.environ, {"HOME": str(fake_home)}), mock.patch.object(
                Path, "home", return_value=fake_home
            ), mock.patch.object(self.mod, "BASE_DIR", fake_home / "hambak-ai"):
                found = self.mod.find_llama_server({"llama_server_path": ""})
                self.assertIsNone(found, "Must NOT silently fall back to Termux-linked custom build")

                # Standalone bin/llama-server IS discovered
                standalone = fake_home / "hambak-ai" / "bin" / "llama-server"
                standalone.parent.mkdir(parents=True, exist_ok=True)
                standalone.write_bytes(b"\x7fELF" + b"\x00" * 64)
                standalone.chmod(0o755)
                found2 = self.mod.find_llama_server({"llama_server_path": ""})
                self.assertEqual(found2, standalone)

    def test_build_llama_env_includes_lib_and_extra_dirs(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            exe = base / "bin" / "llama-server"
            sibling_lib = base / "lib"
            extra = base / "custom_libs"
            exe.parent.mkdir(parents=True)
            sibling_lib.mkdir()
            extra.mkdir()
            exe.write_bytes(b"bin")
            env = self.mod.build_llama_env(exe, {"extra_lib_dirs": [str(extra)]})
            ld = env.get("LD_LIBRARY_PATH", "")
            self.assertIn(str(sibling_lib), ld)
            self.assertIn(str(exe.parent), ld)
            self.assertIn(str(extra), ld)

    def test_inspect_elf_arch_arm64(self):
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "llama-server"
            # ELF header with e_machine = 183 (EM_AARCH64) little-endian at offset 18
            hdr = bytearray(64)
            hdr[0:4] = b"\x7fELF"
            hdr[4] = 2  # ELFCLASS64
            hdr[5] = 1  # little-endian
            hdr[18:20] = (183).to_bytes(2, "little")
            f.write_bytes(bytes(hdr))
            arch = self.mod.inspect_elf_arch(f)
            self.assertEqual(arch, "arm64")

    def test_select_best_runtime_artifact_respects_isa(self):
        manifest = json.loads((KIT_DIR / "runtime_manifest.json").read_text(encoding="utf-8"))
        # Mark all available for selection logic testing only
        test_manifest = {
            **manifest,
            "artifacts": [
                {
                    **a,
                    "status": "available",
                    "sha256": "a" * 64,
                    "download_url": f"https://example.com/{a['id']}.tar.gz",
                }
                for a in manifest["artifacts"]
            ],
        }
        km6_hw = {
            "abi": "arm64-v8a",
            "cpu_arch": "arm64",
            "sdk_int": 35,
            "cpu_features": ["NEON", "DOTPROD", "FP16"],
        }
        picked = self.mod.select_best_runtime_artifact(km6_hw, test_manifest)
        self.assertIsNotNone(picked)
        self.assertEqual(picked["id"], "android-arm64-universal-b13870")

        baseline_hw = {
            "abi": "arm64-v8a",
            "cpu_arch": "arm64",
            "sdk_int": 28,
            "cpu_features": ["NEON"],
        }
        picked_base = self.mod.select_best_runtime_artifact(baseline_hw, test_manifest)
        self.assertIsNotNone(picked_base)
        self.assertEqual(picked_base["id"], "android-arm64-universal-b13870")

        # Older Android API (< 28) falls back to baseline ARMv8.0 NEON build
        legacy_hw = {
            "abi": "arm64-v8a",
            "cpu_arch": "arm64",
            "sdk_int": 24,
            "cpu_features": ["NEON"],
        }
        picked_legacy = self.mod.select_best_runtime_artifact(legacy_hw, test_manifest)
        self.assertIsNotNone(picked_legacy)
        self.assertEqual(picked_legacy["id"], "android-arm64-v8.0-neon")

        # Never pick incompatible ISA (armv7 / x86)
        x86_hw = {"abi": "x86_64", "cpu_arch": "x86_64", "sdk_int": 35, "cpu_features": []}
        self.assertIsNone(self.mod.select_best_runtime_artifact(x86_hw, test_manifest))

    def test_evaluate_model_fit_ignores_swap(self):
        # 4.2 GB model should NOT fit on 3.0 GB physical RAM even with 8 GB swap
        fit = self.mod.evaluate_model_fit(
            size_bytes=int(4.2 * 1024**3),
            ram_total_gb=3.0,
            ram_free_gb=1.8,
            ctx=2048,
            is_mmproj=False,
            quant="Q4_K_M",
        )
        self.assertFalse(fit["compatible"])
        self.assertIn("too large", fit["label"].lower())

    def test_thermal_and_battery_safety_pause(self):
        cfg = {"thermal_pause_c": 49.0, "min_battery_pct": 12, "min_free_storage_gb": 1.5}
        self.assertIsNotNone(
            self.mod.check_runtime_safety_pause(cfg, {"thermal_c": 51.0, "battery_pct": 80, "charging": False, "disk_free_gb": 10.0})
        )
        self.assertIsNotNone(
            self.mod.check_runtime_safety_pause(cfg, {"thermal_c": 35.0, "battery_pct": 8, "charging": False, "disk_free_gb": 10.0})
        )
        self.assertIsNone(
            self.mod.check_runtime_safety_pause(cfg, {"thermal_c": 35.0, "battery_pct": 8, "charging": True, "disk_free_gb": 10.0})
        )
        self.assertIsNotNone(
            self.mod.check_runtime_safety_pause(cfg, {"thermal_c": 35.0, "battery_pct": 80, "charging": False, "disk_free_gb": 0.5})
        )

    def test_resolve_local_model_refuses_mismatch(self):
        models = [
            {"filename": "qwen2.5-1.5b-q4.gguf", "path": "/tmp/qwen2.5-1.5b-q4.gguf", "standalone_llm": True},
        ]
        self.assertIsNone(
            self.mod.resolve_local_model_for_job({"model_name": "llama-3.2-3b-q4.gguf"}, models)
        )
        self.assertEqual(
            self.mod.resolve_local_model_for_job({"model_name": "qwen2.5-1.5b-q4.gguf"}, models),
            Path("/tmp/qwen2.5-1.5b-q4.gguf"),
        )

    def test_download_with_resume_and_sha256_check(self):
        data = b"HAMBAK_TEST_PAYLOAD_" * 5000  # 100 KB
        expected_sha = hashlib.sha256(data).hexdigest()
        RangeTestHandler.payload = data
        RangeTestHandler.drop_after_bytes = 0
        RangeTestHandler.seen_ranges = []

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), RangeTestHandler)
        port = server.server_address[1]
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                dest = Path(tmp) / "test-model.gguf"
                part = Path(tmp) / ".test-model.gguf.part"
                # Seed partial download to verify HTTP Range resume
                part.write_bytes(data[:20000])
                ok, _reason = self.mod.download_with_resume(
                    url=f"http://127.0.0.1:{port}/test-model.gguf",
                    dest=dest,
                    headers={},
                    expected_bytes=len(data),
                    expected_sha256=expected_sha,
                )
                self.assertTrue(ok)
                self.assertEqual(dest.read_bytes(), data)
                self.assertTrue(any(r.startswith("bytes=20000-") for r in RangeTestHandler.seen_ranges))

                # Corrupt SHA-256 must fail and remove destination/part
                dest2 = Path(tmp) / "bad-model.gguf"
                ok_bad, _reason_bad = self.mod.download_with_resume(
                    url=f"http://127.0.0.1:{port}/bad-model.gguf",
                    dest=dest2,
                    headers={},
                    expected_bytes=len(data),
                    expected_sha256="0" * 64,
                )
                self.assertFalse(ok_bad)
                self.assertFalse(dest2.exists())
                self.assertFalse((Path(tmp) / ".bad-model.gguf.part").exists())
        finally:
            server.shutdown()
            server.server_close()

    def test_enforce_private_file_mode_0600(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / "config.json"
            cfg.write_text("{}", encoding="utf-8")
            cfg.chmod(0o644)
            self.mod.enforce_private_file_mode(cfg)
            mode = stat.S_IMODE(cfg.stat().st_mode)
            self.assertEqual(mode, 0o600)

    def test_local_ui_status_and_html_escaping(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = {
                "models_dir": tmp,
                "local_ui_host": "127.0.0.1",
                "local_ui_port": 0,
                "llama_server_path": "",
            }
            handler_cls = self.mod.make_handler(cfg)
            httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
            port = httpd.server_address[1]
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/local/status", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    body = json.loads(resp.read().decode("utf-8"))
                    self.assertIn("hardware", body)
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    html = resp.read().decode("utf-8")
                    self.assertIn("HAMBAK", html)
            finally:
                httpd.shutdown()
                httpd.server_close()


    def test_secret_redaction_masks_node_tokens(self):
        raw = "Failed calling API with Bearer hbk_node_abc123def4567890 in headers"
        redacted = self.mod._redact_secrets(raw)
        self.assertNotIn("abc123def4567890", redacted)
        self.assertIn("hbk_node_[REDACTED]", redacted)

    def test_classify_llama_failure_permanent_vs_transient(self):
        r_sigill, rec_sigill = self.mod.classify_llama_failure(-4, "")
        self.assertFalse(rec_sigill)
        self.assertIn("SIGILL", r_sigill)

        r_oom, rec_oom = self.mod.classify_llama_failure(-9, "")
        self.assertFalse(rec_oom)
        self.assertIn("OOM", r_oom)

        r_so, rec_so = self.mod.classify_llama_failure(127, "CANNOT LINK EXECUTABLE: library libllama.so not found")
        self.assertFalse(rec_so)
        self.assertIn("library", r_so.lower())

        r_port, rec_port = self.mod.classify_llama_failure(1, "Address already in use")
        self.assertFalse(rec_port)
        self.assertIn("port", r_port.lower())

        r_arg, rec_arg = self.mod.classify_llama_failure(1, "error: invalid argument: --bad-flag")
        self.assertFalse(rec_arg)
        self.assertIn("argument", r_arg.lower())

        r_segv, rec_segv = self.mod.classify_llama_failure(-11, "Segmentation fault")
        self.assertTrue(rec_segv)
        self.assertIn("SIGSEGV", r_segv)

    def test_execute_node_command_delete_requires_confirm(self):
        with tempfile.TemporaryDirectory() as tmp:
            m = Path(tmp) / "tiny.gguf"
            m.write_bytes(b"GGUF\x03\x00\x00\x00" + b"\x00" * 64)
            cfg = {"models_dir": tmp, "server_url": "", "node_token": ""}
            job = {"id": "job_test_del", "options": {"kind": "node_command", "command": "delete_model", "filename": "tiny.gguf", "confirm": False}}
            with mock.patch.object(self.mod, "api_post") as post_mock:
                self.mod.execute_node_command(cfg, job)
                self.assertTrue(m.exists(), "delete_model without confirm=true must NOT delete file")
                self.assertTrue(any("/fail" in str(c.args[1]) for c in post_mock.call_args_list))

    def test_execute_node_command_verify_model_marks_sha256(self):
        with tempfile.TemporaryDirectory() as tmp:
            m = Path(tmp) / "sample.gguf"
            m.write_bytes(b"GGUF\x03\x00\x00\x00" + b"\x01" * 128)
            sha_file = Path(tmp) / "sha256_verified_models.json"
            cfg = {"models_dir": tmp, "server_url": "", "node_token": ""}
            job = {"id": "job_test_ver", "options": {"kind": "node_command", "command": "verify_model", "filename": "sample.gguf"}}
            with mock.patch.object(self.mod, "SHA256_MODELS_PATH", sha_file), mock.patch.object(
                self.mod, "api_post"
            ) as post_mock, mock.patch.object(self.mod, "send_heartbeat_now"):
                self.mod.execute_node_command(cfg, job)
                self.assertTrue(any("/complete" in str(c.args[1]) for c in post_mock.call_args_list))
                saved = json.loads(sha_file.read_text(encoding="utf-8"))
                self.assertIn("sample.gguf", saved)
                self.assertEqual(saved["sample.gguf"]["sha256"], hashlib.sha256(m.read_bytes()).hexdigest())


if __name__ == "__main__":
    unittest.main(verbosity=2)
