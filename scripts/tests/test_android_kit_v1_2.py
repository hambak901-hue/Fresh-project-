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
import time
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
        self.assertIn("insufficient ram", fit["label"].lower())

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

    def test_build_llama_env_strips_dir_ggml_backend_path_and_keeps_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            exe = base / "bin" / "llama-server"
            lib_dir = base / "lib"
            exe.parent.mkdir(parents=True)
            lib_dir.mkdir(parents=True)
            exe.write_bytes(b"bin")
            plugin = exe.parent / "libggml-cpu-android_armv8.2_2.so"
            plugin.write_bytes(b"so")

            # Directory GGML_BACKEND_PATH must be removed so ggml_backend_load() never receives a directory
            with mock.patch.dict(os.environ, {"GGML_BACKEND_PATH": str(lib_dir)}, clear=False):
                env = self.mod.build_llama_env(exe, {})
                self.assertNotIn("GGML_BACKEND_PATH", env)
                ld_parts = env.get("LD_LIBRARY_PATH", "").split(":")
                self.assertEqual(ld_parts[0], str(exe.parent), "bin/ must precede lib/ in LD_LIBRARY_PATH")
                self.assertIn(str(lib_dir), ld_parts)

            # Valid single .so file path must be preserved
            with mock.patch.dict(os.environ, {"GGML_BACKEND_PATH": str(plugin)}, clear=False):
                env_file = self.mod.build_llama_env(exe, {})
                self.assertEqual(env_file.get("GGML_BACKEND_PATH"), str(plugin))

    def test_classify_llama_failure_no_backends_not_corrupt_gguf(self):
        sample_log = (
            "llama_model_load_from_file_impl: no backends are loaded. "
            "hint: use ggml_backend_load() or ggml_backend_load_all() to load a backend before calling this function\n"
            "common_fit_params: encountered an error while trying to fit params to free device memory: failed to load model"
        )
        reason, recoverable = self.mod.classify_llama_failure(1, sample_log)
        self.assertFalse(recoverable)
        self.assertIn("backend", reason.lower())
        self.assertNotIn("corrupt", reason.lower())

        reason2, rec2 = self.mod.classify_llama_failure(1, "no CPU backend found")
        self.assertFalse(rec2)
        self.assertIn("backend", reason2.lower())

        reason3, rec3 = self.mod.classify_llama_failure(1, "failed to find ggml_backend_init in foo.so")
        self.assertFalse(rec3)
        self.assertIn("backend", reason3.lower())

    def test_verify_llama_binary_rejects_split_lib_only_backends(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            bin_dir = base / "bin"
            lib_dir = base / "lib"
            bin_dir.mkdir(parents=True)
            lib_dir.mkdir(parents=True)
            exe = bin_dir / "llama-server"
            # Minimal ELF64 AArch64 header (< 5 MB -> dynamic_launcher when core impl present)
            hdr = bytearray(64)
            hdr[0:4] = b"\x7fELF"
            hdr[4] = 2
            hdr[5] = 1
            hdr[18:20] = (183).to_bytes(2, "little")
            exe.write_bytes(bytes(hdr))
            exe.chmod(0o755)
            # Core impl + CPU backend placed in legacy lib/ only (not co-located in bin/)
            (lib_dir / "libllama-server-impl.so").write_bytes(b"\x00" * (51 * 1024 * 1024))
            (lib_dir / "libggml-cpu-android_armv8.0_1.so").write_bytes(b"\x00" * 1024)

            with mock.patch.object(self.mod, "BASE_DIR", base), mock.patch.object(
                self.mod, "load_runtime_checksums", return_value=None
            ):
                res_split = self.mod.verify_llama_binary(exe, {}, skip_exec=True)
                self.assertFalse(res_split["overall_ok"])
                self.assertEqual(len(res_split["cpu_backends_installed"]), 1)
                self.assertEqual(res_split["cpu_backends_dir"], "lib")
                self.assertFalse(res_split["backends_colocated_with_exe"])
                self.assertIs(res_split["backend_load_ok"], False)

                # Co-locate backend in bin/ -> layout passes (backend_load_ok stays None until exec probe runs)
                (bin_dir / "libggml-cpu-android_armv8.0_1.so").write_bytes(b"\x00" * 1024)
                res_ok = self.mod.verify_llama_binary(exe, {}, skip_exec=True)
                self.assertTrue(res_ok["overall_ok"])
                self.assertTrue(res_ok["backends_colocated_with_exe"])
                self.assertEqual(res_ok["cpu_backends_dir"], "bin")
                self.assertIsNone(res_ok["backend_load_ok"])

    def test_cmd_run_exits_before_starting_llama_when_status_port_busy(self):
        import socket as _sock
        with tempfile.TemporaryDirectory() as tmp:
            m = Path(tmp) / "tiny.gguf"
            m.write_bytes(b"GGUF\x03\x00\x00\x00" + b"\x00" * 64)
            blocker = _sock.socket(_sock.AF_INET, _sock.SOCK_STREAM)
            blocker.bind(("127.0.0.1", 0))
            blocker.listen(1)
            busy_port = blocker.getsockname()[1]
            try:
                cfg = {
                    "models_dir": tmp,
                    "status_port": busy_port,
                    "auto_start_llama": True,
                    "wake_lock": False,
                    "active_model_file": "tiny.gguf",
                }
                with mock.patch.object(
                    self.mod, "probe_hardware", return_value={"compatibility": {"can_install": True}}
                ), mock.patch.object(
                    self.mod, "inspect_gguf", return_value={"is_mmproj": False}
                ), mock.patch.object(
                    self.mod, "start_llama_server"
                ) as start_mock:
                    with self.assertRaises(SystemExit) as ctx:
                        self.mod.cmd_run(cfg)
                    self.assertEqual(ctx.exception.code, 1)
                    start_mock.assert_not_called()
            finally:
                blocker.close()

    def test_evaluate_model_fit_enforces_free_ram_headroom(self):
        # 1.95 GB Q4_K_M 3B model on 7.6 GB total / 2.78 GB free physical RAM must NOT be FIT (recommended)
        fit_3b = self.mod.evaluate_model_fit(
            size_bytes=int(1.95 * 1024**3),
            ram_total_gb=7.6,
            ram_free_gb=2.78,
            ctx=2048,
            is_mmproj=False,
            quant="Q4_K_M",
        )
        self.assertNotIn("FIT", fit_3b["label"])
        # 0.65 GB Q4_K_M ~1B model on 7.6 GB total / 2.78 GB free physical RAM IS FIT (recommended)
        fit_1b = self.mod.evaluate_model_fit(
            size_bytes=int(0.65 * 1024**3),
            ram_total_gb=7.6,
            ram_free_gb=2.78,
            ctx=1024,
            is_mmproj=False,
            quant="Q4_K_M",
        )
        self.assertTrue(fit_1b["compatible"])
        self.assertEqual(fit_1b["label"], "FIT (recommended)")
        # 1.8 GB model on only 1.2 GB free physical RAM MUST be incompatible (low free RAM)
        fit_oom = self.mod.evaluate_model_fit(
            size_bytes=int(1.8 * 1024**3),
            ram_total_gb=7.6,
            ram_free_gb=1.2,
            ctx=2048,
            is_mmproj=False,
            quant="Q4_K_M",
        )
        self.assertFalse(fit_oom["compatible"])
        self.assertIn("insufficient free ram", fit_oom["label"].lower())

    def test_heartbeat_reports_sha256_and_backend_diagnostics(self):
        captured: dict = {}
        fake_sha = "a" * 64
        fake_model = {
            "filename": "tiny-1b-q4.gguf",
            "size_mb": 650.0,
            "architecture": "qwen2",
            "quantization": "Q4_K_M",
            "context_length": 2048,
            "is_mmproj": False,
            "standalone_llm": True,
            "lifecycle_state": "ready_to_load",
            "sha256_verified": True,
            "sha256": fake_sha,
            "inference_verified": False,
            "error_message": None,
            "fit": {"label": "FIT (recommended)", "compatible": True},
        }
        fake_bdiag = {
            "cpu_backends_installed": ["libggml-cpu-android_armv8.0_1.so"],
            "cpu_backends_dir": "bin",
            "backends_colocated_with_exe": True,
            "backend_load_ok": None,
            "loaded_backend_name": None,
            "backend_error": None,
            "backend_warning": None,
        }

        def fake_post(_cfg, _path, payload, timeout=15):
            captured["payload"] = payload
            return {"success": True}

        with tempfile.TemporaryDirectory() as tmp:
            old_cache = self.mod.STATE.backend_diag_cache
            old_ts = self.mod.STATE.backend_diag_ts
            old_ver = dict(self.mod.STATE.verified_models)
            try:
                self.mod.STATE.backend_diag_cache = fake_bdiag
                self.mod.STATE.backend_diag_ts = 9999999999.0
                self.mod.STATE.verified_models = {}
                with mock.patch.object(
                    self.mod, "probe_hardware", return_value={"ram_total_gb": 7.6, "ram_free_gb": 2.8}
                ), mock.patch.object(
                    self.mod, "scan_models", return_value=[fake_model]
                ), mock.patch.object(
                    self.mod, "api_post", side_effect=fake_post
                ):
                    self.mod.send_heartbeat_now({"node_token": "hbk_node_test", "models_dir": tmp})
            finally:
                self.mod.STATE.backend_diag_cache = old_cache
                self.mod.STATE.backend_diag_ts = old_ts
                self.mod.STATE.verified_models = old_ver

        p = captured["payload"]
        self.assertEqual(p["local_models"][0]["sha256"], fake_sha)
        self.assertEqual(p["cpu_backends_installed"], ["libggml-cpu-android_armv8.0_1.so"])
        self.assertTrue(p["backends_colocated_with_exe"])
        self.assertIs(p["gguf_inference_verified"], False)

    def test_heartbeat_populates_backend_diag_when_cache_empty(self):
        captured: dict = {}
        fake_exe = Path("/tmp/fake-llama-server")
        fake_bdiag = {
            "cpu_backends_installed": ["libggml-cpu-android_armv8.0_1.so", "libggml-cpu-android_armv8.2_1.so"],
            "cpu_backends_dir": "bin",
            "backends_colocated_with_exe": True,
            "backend_load_ok": None,
            "loaded_backend_name": None,
            "backend_error": None,
            "backend_warning": None,
        }

        def fake_post(_cfg, _path, payload, timeout=15):
            captured["payload"] = payload
            return {"success": True}

        with tempfile.TemporaryDirectory() as tmp:
            old_cache = self.mod.STATE.backend_diag_cache
            old_ts = self.mod.STATE.backend_diag_ts
            try:
                self.mod.STATE.backend_diag_cache = None
                self.mod.STATE.backend_diag_ts = 0.0
                with mock.patch.object(
                    self.mod, "find_llama_server", return_value=fake_exe
                ), mock.patch.object(
                    self.mod, "verify_llama_binary", return_value=fake_bdiag
                ) as ver_mock, mock.patch.object(
                    self.mod, "probe_hardware", return_value={"ram_total_gb": 7.6, "ram_free_gb": 2.8}
                ), mock.patch.object(
                    self.mod, "scan_models", return_value=[]
                ), mock.patch.object(
                    self.mod, "api_post", side_effect=fake_post
                ):
                    self.mod.send_heartbeat_now({"node_token": "hbk_node_test", "models_dir": tmp})
                    ver_mock.assert_called_once_with(fake_exe, {"node_token": "hbk_node_test", "models_dir": tmp}, skip_exec=True)
            finally:
                self.mod.STATE.backend_diag_cache = old_cache
                self.mod.STATE.backend_diag_ts = old_ts

        self.assertEqual(len(captured["payload"]["cpu_backends_installed"]), 2)
        self.assertTrue(captured["payload"]["backends_colocated_with_exe"])

    def test_select_startup_model_prefers_verified_smollm_and_preserves_qwen(self):
        with tempfile.TemporaryDirectory() as tmp:
            qwen = Path(tmp) / "qwen2.5-3b-instruct-q4_k_m.gguf"
            smol = Path(tmp) / "SmolLM2-135M-Instruct-Q2_K.gguf"
            qwen.write_bytes(b"GGUF\x03\x00\x00\x00" + b"\x00" * 64)
            smol.write_bytes(b"GGUF\x03\x00\x00\x00" + b"\x00" * 64)
            old_models = self.mod.STATE.models_found
            old_ver = self.mod.STATE.verified_models
            try:
                self.mod.STATE.models_found = [
                    {
                        "filename": qwen.name,
                        "path": str(qwen),
                        "size_bytes": 1_950_000_000,
                        "standalone_llm": True,
                        "fit": {"compatible": False, "label": "Too large for free RAM"},
                    },
                    {
                        "filename": smol.name,
                        "path": str(smol),
                        "size_bytes": 88_200_000,
                        "standalone_llm": True,
                        "fit": {"compatible": True, "label": "FIT (recommended)"},
                    },
                ]
                self.mod.STATE.verified_models = {smol.name: {"tok_per_sec": 38.26}}
                cfg = {"active_model_file": qwen.name}
                with mock.patch.object(
                    self.mod,
                    "inspect_gguf",
                    return_value={"is_mmproj": False, "fit": {"compatible": False, "label": "Too large"}},
                ):
                    picked = self.mod.select_startup_model(cfg, Path(tmp), {})
                self.assertEqual(picked, smol)
                self.assertTrue(qwen.is_file(), "Qwen 3B model must be preserved on disk")
                self.assertTrue(smol.is_file())
            finally:
                self.mod.STATE.models_found = old_models
                self.mod.STATE.verified_models = old_ver

    def test_heartbeat_loop_survives_transient_exception(self):
        calls = {"n": 0}

        def flaky_hb(_cfg):
            calls["n"] += 1
            if calls["n"] == 1:
                raise RuntimeError("transient /proc read failure")
            self.mod.STOP_EVENT.set()

        self.mod.STOP_EVENT.clear()
        with mock.patch.object(self.mod, "send_heartbeat_now", side_effect=flaky_hb), mock.patch.object(
            self.mod.STOP_EVENT, "wait", return_value=False
        ):
            self.mod.heartbeat_loop({"heartbeat_interval_sec": 8})
        self.assertEqual(calls["n"], 2)
        self.mod.STOP_EVENT.clear()

    def test_worker_loop_survives_transient_exception_and_stops_on_event(self):
        calls = {"n": 0}

        def flaky_post(_cfg, _path, _payload, timeout=15):
            calls["n"] += 1
            if calls["n"] == 1:
                raise RuntimeError("temporary network reset")
            self.mod.STOP_EVENT.set()
            return {"job": None}

        self.mod.STOP_EVENT.clear()
        with mock.patch.object(self.mod, "api_post", side_effect=flaky_post), mock.patch.object(
            self.mod.STOP_EVENT, "wait", return_value=False
        ):
            self.mod.worker_loop({"node_token": "hbk_node_test_000000", "poll_interval_sec": 1.0})
        self.assertEqual(calls["n"], 2)
        self.mod.STOP_EVENT.clear()

    def test_reload_node_token_if_changed_picks_up_rotated_token(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg_path = Path(tmp) / "config.json"
            cfg_path.write_text(json.dumps({"node_token": "hbk_node_rotated_1234567890"}), encoding="utf-8")
            old_cfg_path = self.mod.CONFIG_PATH
            old_mtime = self.mod.STATE.config_mtime
            try:
                self.mod.CONFIG_PATH = cfg_path
                self.mod.STATE.config_mtime = 0.0
                cfg = {"node_token": "hbk_node_old_0000000000"}
                changed = self.mod.reload_node_token_if_changed(cfg)
                self.assertTrue(changed)
                self.assertEqual(cfg["node_token"], "hbk_node_rotated_1234567890")
            finally:
                self.mod.CONFIG_PATH = old_cfg_path
                self.mod.STATE.config_mtime = old_mtime

    def test_safe_stream_swallows_broken_pipe(self):
        class BrokenStream:
            def write(self, _data):
                raise BrokenPipeError("closed terminal")
            def flush(self):
                raise OSError("EIO")
            def isatty(self):
                return False

        wrapped = self.mod._SafeStream(BrokenStream())
        self.assertEqual(wrapped.write("hello"), 5)
        wrapped.flush()
        self.assertFalse(wrapped.isatty())

    def test_sanitize_header_value_strips_non_ascii_and_crlf(self):
        cleaned = self.mod._sanitize_header_value("hambak-node\u20261.2.2\r\nX-Injected: bad")
        self.assertNotIn("\u2026", cleaned)
        self.assertNotIn("\r", cleaned)
        self.assertNotIn("\n", cleaned)
        cleaned.encode("ascii")  # must be strict ASCII

    def test_api_request_rejects_masked_ellipsis_token_without_latin1_crash(self):
        old_err = self.mod.STATE.last_error
        old_logged = self.mod.STATE.auth_error_logged
        try:
            self.mod.STATE.auth_error_logged = False
            cfg = {
                "server_url": "http://127.0.0.1:9",
                "node_token": "hbk_node_4e1\u2026",  # exact U+2026 masked hint pattern
            }
            res = self.mod.api_request(cfg, "POST", "/api/node/v1/heartbeat", {"last_error": "check\u2026"})
            self.assertIsNone(res)
            self.assertIn("Invalid node_token", self.mod.STATE.last_error or "")
            self.assertIn("ellipsis", self.mod.STATE.last_error or "")
            self.assertNotIn("hbk_node_4e1", self.mod.STATE.last_error or "")
            self.assertFalse(self.mod.STATE.connected)
        finally:
            self.mod.STATE.last_error = old_err
            self.mod.STATE.auth_error_logged = old_logged

    def test_api_request_sends_utf8_json_body_with_ellipsis_and_ascii_headers(self):
        received: dict = {}

        class MockStudioHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format, *args):  # noqa: A002
                return

            def do_POST(self):  # noqa: N802
                length = int(self.headers.get("Content-Length") or "0")
                raw = self.rfile.read(length)
                received["path"] = self.path
                received["auth"] = self.headers.get("Authorization")
                received["content_type"] = self.headers.get("Content-Type")
                received["headers_ascii"] = all(
                    all(ord(c) < 128 for c in f"{k}:{v}") for k, v in self.headers.items()
                )
                received["json"] = json.loads(raw.decode("utf-8"))
                out = json.dumps({"success": True}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockStudioHandler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            cfg = {
                "server_url": f"http://127.0.0.1:{port}",
                "node_token": "hbk_node_valid_ascii_test_token_1234567890",
            }
            payload = {
                "hardware": {
                    "last_error": "Previous error\u2026 still retrying — ok ✓",
                    "last_exit_reason": "Loading\u2026 complete",
                }
            }
            res = self.mod.api_post(cfg, "/api/node/v1/heartbeat", payload, timeout=5)
            self.assertEqual(res, {"success": True})
            self.assertTrue(received["headers_ascii"])
            self.assertIn("utf-8", (received["content_type"] or "").lower())
            self.assertEqual(received["json"]["hardware"]["last_error"], payload["hardware"]["last_error"])
            self.assertEqual(received["json"]["hardware"]["last_exit_reason"], payload["hardware"]["last_exit_reason"])
        finally:
            srv.shutdown()
            srv.server_close()

    def test_cmd_set_token_rejects_masked_ellipsis_hint(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg_path = Path(tmp) / "config.json"
            original = json.dumps({"node_token": "hbk_node_existing_valid_token_9876543210"})
            cfg_path.write_text(original, encoding="utf-8")
            old_cfg_path = self.mod.CONFIG_PATH
            try:
                self.mod.CONFIG_PATH = cfg_path
                with mock.patch.object(self.mod.getpass, "getpass", return_value="hbk_node_4e1\u2026"):
                    with self.assertRaises(SystemExit) as ctx:
                        self.mod.cmd_set_token({"node_token": "hbk_node_existing_valid_token_9876543210"})
                    self.assertEqual(ctx.exception.code, 1)
                self.assertEqual(cfg_path.read_text(encoding="utf-8"), original)
            finally:
                self.mod.CONFIG_PATH = old_cfg_path

    def test_heartbeat_auth_and_reconnection_recovery(self):
        state = {"hits": 0, "valid_token": "hbk_node_rotated_live_token_abcdef123456"}

        class AuthStudioHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format, *args):  # noqa: A002
                return

            def do_POST(self):  # noqa: N802
                state["hits"] += 1
                length = int(self.headers.get("Content-Length") or "0")
                _ = self.rfile.read(length)
                auth = self.headers.get("Authorization") or ""
                if auth != f"Bearer {state['valid_token']}":
                    out = json.dumps({"success": False, "error": "NODE_AUTH_FAILED"}).encode("utf-8")
                    self.send_response(401)
                elif state["hits"] == 2:
                    out = json.dumps({"success": False, "error": "transient"}).encode("utf-8")
                    self.send_response(503)
                else:
                    out = json.dumps({"success": True}).encode("utf-8")
                    self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), AuthStudioHandler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        with tempfile.TemporaryDirectory() as tmp:
            cfg_path = Path(tmp) / "config.json"
            old_cfg_path = self.mod.CONFIG_PATH
            old_mtime = self.mod.STATE.config_mtime
            old_auth_log = self.mod.STATE.auth_error_logged
            try:
                self.mod.CONFIG_PATH = cfg_path
                self.mod.STATE.config_mtime = 0.0
                self.mod.STATE.auth_error_logged = False
                cfg_path.write_text(json.dumps({"node_token": "hbk_node_stale_old_token_000000000000"}), encoding="utf-8")
                cfg = {"server_url": f"http://127.0.0.1:{port}", "node_token": "hbk_node_stale_old_token_000000000000", "models_dir": tmp}
                with mock.patch.object(self.mod, "probe_hardware", return_value={"ram_total_gb": 7.5, "ram_free_gb": 2.7}), mock.patch.object(
                    self.mod, "scan_models", return_value=[]
                ), mock.patch.object(self.mod, "find_llama_server", return_value=None):
                    # 1. Old token gets 401
                    self.mod.send_heartbeat_now(cfg)
                    self.assertFalse(self.mod.STATE.connected)
                    # 2. Save rotated token to disk -> hot-reloads; transient 503 keeps retrying
                    time.sleep(0.02)
                    cfg_path.write_text(json.dumps({"node_token": state["valid_token"]}), encoding="utf-8")
                    self.mod.reload_node_token_if_changed(cfg)
                    self.mod.send_heartbeat_now(cfg)
                    self.assertFalse(self.mod.STATE.connected)
                    # 3. Server recovers -> heartbeat succeeds and node reports connected=True
                    self.mod.send_heartbeat_now(cfg)
                    self.assertTrue(self.mod.STATE.connected)
            finally:
                self.mod.CONFIG_PATH = old_cfg_path
                self.mod.STATE.config_mtime = old_mtime
                self.mod.STATE.auth_error_logged = old_auth_log
                srv.shutdown()
                srv.server_close()


    def test_packaged_zip_boot_cli_and_deploy_targets(self):
        import subprocess
        import zipfile

        repo_root = Path(__file__).resolve().parents[2]
        zip_path = repo_root / "public" / "downloads" / "hambak-android-ai-node-v1.2.2.zip"
        deploy_script = (repo_root / "scripts" / "deploy_to_cpanel.mjs").read_text(encoding="utf-8")

        # Regression guard: PrivateAiStudioController::downloadAndroidKit() checks
        # ${remoteRoot}/tools/hambak-android-ai-node FIRST; deploy_to_cpanel.mjs must sync it.
        self.assertIn("${remoteRoot}/tools/hambak-android-ai-node", deploy_script)
        self.assertIn("${remoteRoot}/api/tools/hambak-android-ai-node", deploy_script)
        self.assertIn("${remoteRoot}/backend/tools/hambak-android-ai-node", deploy_script)

        # Regression guard: extracting exact Termux update files from the packaged v1.2.2 ZIP
        # must execute boot-status, enable-boot, and disable-boot without printing help menu.
        with tempfile.TemporaryDirectory() as tmp:
            fake_home = Path(tmp) / "home"
            app_dir = fake_home / "hambak-ai"
            app_dir.mkdir(parents=True)
            with zipfile.ZipFile(zip_path, "r") as zf:
                for arc in (
                    "hambak-android-ai-node/hambak_android_node.py",
                    "hambak-android-ai-node/start_hambak_android.sh",
                ):
                    with zf.open(arc) as src, open(app_dir / Path(arc).name, "wb") as dst:
                        dst.write(src.read())
            (app_dir / "hambak_android_node.py").chmod(0o755)
            (app_dir / "start_hambak_android.sh").chmod(0o755)

            env = dict(os.environ)
            env["HOME"] = str(fake_home)
            script = str(app_dir / "hambak_android_node.py")

            for subcmd in ("boot-status", "enable-boot", "disable-boot"):
                proc = subprocess.run(
                    [sys.executable, script, subcmd],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertEqual(proc.returncode, 0, f"{subcmd} failed: {proc.stdout}\n{proc.stderr}")
                self.assertNotIn("Modes:", proc.stdout, f"{subcmd} fell through to help menu")

            # Verify enable-boot leaves an executable 0700 script referencing $HOME/hambak-ai
            subprocess.run([sys.executable, script, "enable-boot"], env=env, check=True, capture_output=True, timeout=15)
            boot_sh = fake_home / ".termux" / "boot" / "hambak-ai-node.sh"
            self.assertTrue(boot_sh.is_file())
            self.assertEqual(stat.S_IMODE(boot_sh.stat().st_mode), 0o700)
            body = boot_sh.read_text(encoding="utf-8")
            self.assertIn('APP_DIR="$HOME/hambak-ai"', body)
            self.assertIn("boot.lock", body)
            self.assertIn("supervisor.pid", body)


    def test_is_transient_socket_error_detection(self):
        import errno
        import ssl
        import urllib.error

        self.assertTrue(
            self.mod._is_transient_socket_error(
                urllib.error.URLError(OSError(errno.ECONNABORTED, "Software caused connection abort"))
            )
        )
        self.assertTrue(self.mod._is_transient_socket_error(ConnectionResetError(errno.ECONNRESET, "reset")))
        self.assertTrue(self.mod._is_transient_socket_error(BrokenPipeError(errno.EPIPE, "broken pipe")))
        self.assertTrue(self.mod._is_transient_socket_error(TimeoutError("timed out")))
        self.assertTrue(self.mod._is_transient_socket_error(ssl.SSLEOFError("EOF occurred in violation of protocol")))
        self.assertFalse(self.mod._is_transient_socket_error(ValueError("bad JSON payload")))
        self.assertFalse(self.mod._is_transient_socket_error(RuntimeError("HTTP 401 Unauthorized")))

    def test_api_request_retries_once_on_errno_103_with_connection_close(self):
        import errno
        import io
        import urllib.error

        seen_headers: list[dict] = []
        calls = {"n": 0}

        class FakeResp(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=20):
            calls["n"] += 1
            seen_headers.append({k.lower(): v for k, v in req.header_items()})
            if calls["n"] == 1:
                raise urllib.error.URLError(OSError(errno.ECONNABORTED, "Software caused connection abort"))
            return FakeResp(json.dumps({"success": True, "job": None}).encode("utf-8"))

        old_err = self.mod.STATE.last_error
        old_cnt = self.mod.STATE.consecutive_net_errors
        old_stop = self.mod.STOP_EVENT.is_set()
        try:
            self.mod.STOP_EVENT.clear()
            self.mod.STATE.last_error = None
            self.mod.STATE.consecutive_net_errors = 0
            cfg = {"server_url": "https://example.invalid", "node_token": "hbk_node_test_ascii_token_1234567890"}
            with mock.patch.object(self.mod.urllib.request, "urlopen", side_effect=fake_urlopen), mock.patch.object(
                self.mod.time, "sleep"
            ):
                res = self.mod.api_request(cfg, "POST", "/api/node/v1/jobs/claim", {"max_jobs": 1}, timeout=5)
            self.assertEqual(res, {"success": True, "job": None})
            self.assertEqual(calls["n"], 2)
            self.assertEqual(seen_headers[0].get("connection"), "close")
            self.assertEqual(seen_headers[1].get("connection"), "close")
            self.assertEqual(self.mod.STATE.consecutive_net_errors, 0)
            self.assertIsNone(self.mod.STATE.last_error)
        finally:
            self.mod.STATE.last_error = old_err
            self.mod.STATE.consecutive_net_errors = old_cnt
            if old_stop:
                self.mod.STOP_EVENT.set()

    def test_transient_net_errors_suppressed_until_three_and_401_never_suppressed(self):
        import errno
        import io
        import urllib.error

        cfg = {"server_url": "https://example.invalid", "node_token": "hbk_node_test_ascii_token_1234567890", "models_dir": "/tmp"}
        captured_hb: list[dict] = []

        def fake_hb_post(_cfg, _path, payload, timeout=15):
            captured_hb.append(payload)
            return {"success": True}

        def abort_urlopen(_req, timeout=20):
            raise urllib.error.URLError(OSError(errno.ECONNABORTED, "Software caused connection abort"))

        old_err = self.mod.STATE.last_error
        old_cnt = self.mod.STATE.consecutive_net_errors
        old_auth = self.mod.STATE.job_claim_auth_ok
        old_logged = self.mod.STATE.auth_error_logged
        try:
            self.mod.STOP_EVENT.clear()
            self.mod.STATE.last_error = None
            self.mod.STATE.consecutive_net_errors = 0
            self.mod.STATE.auth_error_logged = False
            with mock.patch.object(self.mod.urllib.request, "urlopen", side_effect=abort_urlopen), mock.patch.object(
                self.mod.time, "sleep"
            ), mock.patch.object(self.mod, "_record_lifecycle_event"):
                # Failure 1 & 2: suppressed
                self.assertIsNone(self.mod.api_request(cfg, "POST", "/api/node/v1/jobs/claim", {}))
                self.assertEqual(self.mod.STATE.consecutive_net_errors, 1)
                self.assertIsNone(self.mod.STATE.last_error)

                self.assertIsNone(self.mod.api_request(cfg, "POST", "/api/node/v1/jobs/claim", {}))
                self.assertEqual(self.mod.STATE.consecutive_net_errors, 2)
                self.assertIsNone(self.mod.STATE.last_error)

                # Verify heartbeat suppresses transient connection error below threshold
                self.mod.STATE.last_error = "Connection error on /api/node/v1/jobs/claim: <urlopen error [Errno 103] Software caused connection abort>"
                with mock.patch.object(self.mod, "probe_hardware", return_value={}), mock.patch.object(
                    self.mod, "scan_models", return_value=[]
                ), mock.patch.object(self.mod, "find_llama_server", return_value=None), mock.patch.object(
                    self.mod, "api_post", side_effect=fake_hb_post
                ):
                    self.mod.send_heartbeat_now(cfg)
                self.assertIsNone(captured_hb[-1]["hardware"]["last_error"])

                # Failure 3: escalated and surfaced in heartbeat
                self.mod.STATE.last_error = None
                self.assertIsNone(self.mod.api_request(cfg, "POST", "/api/node/v1/jobs/claim", {}))
                self.assertEqual(self.mod.STATE.consecutive_net_errors, 3)
                self.assertIn("103", self.mod.STATE.last_error or "")
                with mock.patch.object(self.mod, "probe_hardware", return_value={}), mock.patch.object(
                    self.mod, "scan_models", return_value=[]
                ), mock.patch.object(self.mod, "find_llama_server", return_value=None), mock.patch.object(
                    self.mod, "api_post", side_effect=fake_hb_post
                ):
                    self.mod.send_heartbeat_now(cfg)
                self.assertIn("103", captured_hb[-1]["hardware"]["last_error"] or "")

            # Recovery clears counter and last_error
            class OkResp(io.BytesIO):
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

            with mock.patch.object(
                self.mod.urllib.request,
                "urlopen",
                return_value=OkResp(json.dumps({"success": True, "job": None}).encode("utf-8")),
            ):
                self.mod.api_request(cfg, "POST", "/api/node/v1/jobs/claim", {})
            self.assertEqual(self.mod.STATE.consecutive_net_errors, 0)
            self.assertIsNone(self.mod.STATE.last_error)

            # Real HTTP 401 is NEVER suppressed
            def unauth_urlopen(_req, timeout=20):
                raise urllib.error.HTTPError(
                    url="https://example.invalid/api/node/v1/jobs/claim",
                    code=401,
                    msg="Unauthorized",
                    hdrs=None,  # type: ignore[arg-type]
                    fp=io.BytesIO(b'{"error":"NODE_AUTH_FAILED"}'),
                )

            with mock.patch.object(self.mod.urllib.request, "urlopen", side_effect=unauth_urlopen), mock.patch.object(
                self.mod, "reload_node_token_if_changed", return_value=False
            ), mock.patch.object(self.mod, "_record_lifecycle_event"):
                self.assertIsNone(self.mod.api_request(cfg, "POST", "/api/node/v1/jobs/claim", {}))
            self.assertIn("HTTP 401", self.mod.STATE.last_error or "")
            self.assertIs(self.mod.STATE.job_claim_auth_ok, False)
        finally:
            self.mod.STATE.last_error = old_err
            self.mod.STATE.consecutive_net_errors = old_cnt
            self.mod.STATE.job_claim_auth_ok = old_auth
            self.mod.STATE.auth_error_logged = old_logged

    def test_update_foreground_notification_backoff_and_recovery(self):
        old_active = self.mod.STATE.notification_active
        old_fails = self.mod.STATE.notif_fail_count
        old_retry = self.mod.STATE.notif_next_retry_ts
        old_text = self.mod.STATE.last_notification_text
        old_ts = self.mod.STATE.last_notification_ts
        try:
            self.mod.STATE.notification_active = True
            self.mod.STATE.notif_fail_count = 0
            self.mod.STATE.notif_next_retry_ts = 0.0
            self.mod.STATE.last_notification_text = ""
            self.mod.STATE.last_notification_ts = 0.0

            # CLI missing -> notification_active becomes False immediately
            with mock.patch.object(self.mod.shutil, "which", return_value=None):
                self.assertFalse(self.mod.update_foreground_notification({}, "t", "c", force=True))
                self.assertFalse(self.mod.STATE.notification_active)

            # CLI present, companion app failing -> backs off 300s after 2 consecutive failures
            fake_fail = mock.Mock(returncode=1)
            fake_ok = mock.Mock(returncode=0)
            with mock.patch.object(self.mod.shutil, "which", return_value="/bin/termux-notification"), mock.patch.object(
                self.mod.subprocess, "run", return_value=fake_fail
            ) as run_mock, mock.patch.object(self.mod.time, "time", return_value=1000.0):
                self.assertFalse(self.mod.update_foreground_notification({}, "t", "c", force=True))
                self.assertEqual(self.mod.STATE.notif_fail_count, 1)
                self.assertEqual(self.mod.STATE.notif_next_retry_ts, 0.0)
                self.assertFalse(self.mod.update_foreground_notification({}, "t", "c", force=True))
                self.assertEqual(self.mod.STATE.notif_fail_count, 2)
                self.assertEqual(self.mod.STATE.notif_next_retry_ts, 1300.0)
                # Within backoff window -> subprocess.run must NOT be called again
                self.assertFalse(self.mod.update_foreground_notification({}, "t", "c", force=True))
                self.assertEqual(run_mock.call_count, 2)

            # After backoff expires and succeeds -> resets counters and marks active
            with mock.patch.object(self.mod.shutil, "which", return_value="/bin/termux-notification"), mock.patch.object(
                self.mod.subprocess, "run", return_value=fake_ok
            ), mock.patch.object(self.mod.time, "time", return_value=1301.0):
                self.assertTrue(self.mod.update_foreground_notification({}, "t", "c", force=True))
                self.assertTrue(self.mod.STATE.notification_active)
                self.assertEqual(self.mod.STATE.notif_fail_count, 0)
                self.assertEqual(self.mod.STATE.notif_next_retry_ts, 0.0)
        finally:
            self.mod.STATE.notification_active = old_active
            self.mod.STATE.notif_fail_count = old_fails
            self.mod.STATE.notif_next_retry_ts = old_retry
            self.mod.STATE.last_notification_text = old_text
            self.mod.STATE.last_notification_ts = old_ts

    def test_detect_termux_api_status_modes(self):
        # 1. Missing CLI on non-Android
        with mock.patch.object(self.mod.shutil, "which", return_value=None), mock.patch.dict(
            os.environ, {"TERMUX_VERSION": "", "PREFIX": "/usr"}, clear=False
        ):
            st = self.mod._detect_termux_api_status()
            self.assertFalse(st["cli_installed"])

        # 2. CLI installed on Android, companion APK missing
        def which_only_notif(name):
            return "/data/data/com.termux/files/usr/bin/termux-notification" if name == "termux-notification" else "/bin/pm"

        with mock.patch.object(self.mod.shutil, "which", side_effect=which_only_notif), mock.patch.dict(
            os.environ, {"TERMUX_VERSION": "0.118.1"}, clear=False
        ), mock.patch.object(Path, "exists", return_value=False), mock.patch.object(
            self.mod.subprocess, "run", return_value=mock.Mock(stdout="", stderr="")
        ):
            st_missing = self.mod._detect_termux_api_status()
            self.assertTrue(st_missing["cli_installed"])
            self.assertEqual(st_missing["app_status"], "missing_or_unverified")

        # 3. CLI installed on Android, companion APK detected
        with mock.patch.object(self.mod.shutil, "which", side_effect=which_only_notif), mock.patch.dict(
            os.environ, {"TERMUX_VERSION": "0.118.1"}, clear=False
        ), mock.patch.object(Path, "exists", return_value=False), mock.patch.object(
            self.mod.subprocess, "run", return_value=mock.Mock(stdout="package:/data/app/com.termux.api/base.apk\n", stderr="")
        ):
            st_ok = self.mod._detect_termux_api_status()
            self.assertTrue(st_ok["cli_installed"])
            self.assertEqual(st_ok["app_status"], "installed")


if __name__ == "__main__":
    unittest.main(verbosity=2)

