#!/usr/bin/env python3
"""
HAMBAK Universal Android Private AI Node — v1.2.2
Device-independent ARM64 runtime. Zero external pip dependencies (Python 3.9+ stdlib only).

Modes:
  python3 hambak_android_node.py probe [--json]            Full hardware, ISA, thermal & RAM report
  python3 hambak_android_node.py check [--json]            Pre-install compatibility report (exit 2 if unsupported)
  python3 hambak_android_node.py runtime-info [--json]     Check executable, ELF arch, libs & --version
  python3 hambak_android_node.py verify-runtime [--json]   Strict SHA-256, library & startup verification
  python3 hambak_android_node.py install-runtime [--force] Select, download & SHA-256 verify runtime binary
  python3 hambak_android_node.py set-token                 Securely save/update Studio node token (chmod 600)
  python3 hambak_android_node.py models [--json]           List local + library GGUFs with fit & lifecycle states
  python3 hambak_android_node.py download <id|index>       Resumable HTTP Range download + SHA-256 verify GGUF
  python3 hambak_android_node.py diag [--json]             Zero-secret diagnostic bundle (with crash exit codes)
  python3 hambak_android_node.py test-local [--model F]    Run real GGUF load + token generation check
  python3 hambak_android_node.py daemon | restart          Start/restart persistent supervised background service
  python3 hambak_android_node.py status | stop             Inspect or cleanly stop supervisor, agent & llama-server
  python3 hambak_android_node.py enable-boot | disable-boot | boot-status  Opt-in Termux:Boot recovery
  python3 hambak_android_node.py battery-guide             Show device-specific Android battery optimization steps
  python3 hambak_android_node.py uninstall [--purge-models] Cleanly remove runtime files (keeps models by default)
  python3 hambak_android_node.py run [--supervised]        Run agent directly (use 'daemon' for background)
"""

from __future__ import annotations

import atexit
import hashlib
import html
import json
import os
import platform
import re
import shutil
import signal
import struct
import subprocess
import sys
import tarfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import getpass
import random
import socket
import tempfile

try:
    import fcntl
except Exception:
    fcntl = None  # type: ignore[assignment]

VERSION = "hambak-android-node-1.2.2"
KIT_VERSION = "1.2.2"
BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = BASE_DIR / "config.json"
DEFAULT_MODELS_DIR = BASE_DIR / "models"
LOGS_DIR = BASE_DIR / "logs"
HISTORY_PATH = BASE_DIR / "local_chat_history.json"
VERIFIED_MODELS_PATH = BASE_DIR / "inference_verified_models.json"
SHA256_MODELS_PATH = BASE_DIR / "sha256_verified_models.json"
LOCAL_MANIFEST_PATH = BASE_DIR / "runtime_manifest.json"
RUNTIME_CHECKSUMS_PATH = BASE_DIR / "runtime_checksums.json"
BACKUP_BIN_DIR = BASE_DIR / "bin.bak"
BACKUP_LIB_DIR = BASE_DIR / "lib.bak"
SUPERVISOR_PID_PATH = LOGS_DIR / "supervisor.pid"
SUPERVISOR_LOCK_PATH = LOGS_DIR / "supervisor.lock"
NODE_PID_PATH = LOGS_DIR / "node.pid"
NODE_LOCK_PATH = LOGS_DIR / "node.lock"
LLAMA_PID_PATH = LOGS_DIR / "llama.pid"
STOP_FLAG_PATH = LOGS_DIR / "stop.flag"
LIFECYCLE_LOG_PATH = LOGS_DIR / "lifecycle_events.jsonl"
ACTIVE_JOB_PATH = LOGS_DIR / "active_job.json"
PENDING_COMPLETIONS_PATH = LOGS_DIR / "pending_completions.json"
NOTIFICATION_ID = "hambak-ai-node"
BOOT_SCRIPT_PATH = Path.home() / ".termux" / "boot" / "hambak-ai-node.sh"
STOP_EVENT = threading.Event()
HB_WAKE_EVENT = threading.Event()
WORKER_WAKE_EVENT = threading.Event()


def _wake_all_loops() -> None:
    HB_WAKE_EVENT.set()
    WORKER_WAKE_EVENT.set()

LLAMA_LOCK = threading.Lock()
_SECRET_TOKEN_RE = re.compile(r"hbk_node_[A-Za-z0-9]{12,}")


def _redact_secrets(text: str) -> str:
    if not text:
        return ""
    return _SECRET_TOKEN_RE.sub("hbk_node_[REDACTED]", str(text))


def _sanitize_header_value(value: Any) -> str:
    """Guarantee strict ASCII single-line HTTP header values so http.client never raises latin-1 errors."""
    raw = str(value or "").replace("\r", " ").replace("\n", " ")
    return raw.encode("ascii", errors="ignore").decode("ascii").strip()


def _validate_node_token(raw_token: str) -> Tuple[bool, str]:
    """Validate that a configured node token is a full ASCII credential, not a masked UI prefix hint."""
    token = str(raw_token or "").strip()
    if not token:
        return False, "empty"
    if "\u2026" in token or "..." in token:
        return False, "contains a masked ellipsis ('…') prefix hint instead of the full API key"
    if any(ord(ch) > 127 or ord(ch) < 33 for ch in token):
        return False, "contains non-ASCII or whitespace/control characters"
    if not token.startswith("hbk_node_"):
        return False, "does not start with 'hbk_node_'"
    if len(token) < 20:
        return False, "looks like a truncated prefix hint instead of the full API key"
    return True, ""


def _build_auth_headers(cfg: Dict[str, Any], extra: Optional[Dict[str, str]] = None) -> Tuple[Dict[str, str], Optional[str]]:
    """Build strict ASCII-safe HTTP headers with validated Bearer token when configured."""
    headers: Dict[str, str] = {"User-Agent": _sanitize_header_value(VERSION)}
    if extra:
        for k, v in extra.items():
            hk = _sanitize_header_value(k)
            if hk:
                headers[hk] = _sanitize_header_value(v)
    raw_token = str(cfg.get("node_token") or "").strip()
    if raw_token:
        ok, reason = _validate_node_token(raw_token)
        if not ok:
            return headers, reason
        headers["Authorization"] = f"Bearer {raw_token}"
    return headers, None

ANDROID_SYSTEM_LIBS = {
    "libc.so", "libm.so", "libdl.so", "liblog.so",
    "libandroid.so", "libz.so", "libvulkan.so", "ld-android.so",
}
TERMUX_ONLY_LIB_PREFIXES = (
    "libc++_shared.so", "libomp.so", "libandroid-support.so",
    "libandroid-spawn.so", "libandroid-shmem.so", "libiconv.so",
)
DYNAMIC_CORE_LIBS = (
    "libllama-server-impl.so",
    "libllama-common.so",
    "libmtmd.so",
    "libllama.so",
    "libggml.so",
    "libggml-base.so",
)

DEFAULT_CONFIG: Dict[str, Any] = {
    "server_url": "https://hambaktech.com.ng",
    "node_token": "",
    "device_class": "android_local",
    "is_always_on": False,
    "max_concurrent": 1,
    "accepts_tasks": True,
    "llama_server_path": "",
    "extra_lib_dirs": [],
    "models_dir": str(DEFAULT_MODELS_DIR),
    "active_model_file": "",
    "auto_switch_model": True,
    "llama_host": "127.0.0.1",
    "llama_port": 8089,
    "status_port": 8090,
    "context_size": 0,
    "cpu_threads": 0,
    "heartbeat_interval_sec": 12,
    "heartbeat_timeout_sec": 10,
    "poll_interval_sec": 1.8,
    "max_tokens_default": 0,
    "auto_start_llama": True,
    "wake_lock": True,
    "wake_lock_refresh_sec": 90,
    "foreground_notification": True,
    "supervisor_enabled": True,
    "max_supervisor_backoff_sec": 60,
    "thermal_throttle_c": 42.0,
    "thermal_pause_c": 49.0,
    "min_battery_pct": 12,
    "min_free_storage_gb": 1.5,
    "max_restart_attempts": 3,
    "runtime_manifest_url": "/api/node/v1/runtime/manifest",
    "auto_update_runtime": False,
}

FILE_TYPES = {
    0: "F32", 1: "F16", 2: "Q4_0", 3: "Q4_1", 7: "Q8_0", 8: "Q8_1",
    10: "Q2_K", 11: "Q3_K_S", 12: "Q3_K_M", 13: "Q3_K_L",
    14: "Q4_K_S", 15: "Q4_K_M", 16: "Q5_K_S", 17: "Q5_K_M",
    18: "Q6_K", 32: "BF16", 36: "Q5_0", 37: "Q5_1",
}

ARM_FEATURE_MAP = [
    ("asimd", "NEON"),
    ("neon", "NEON"),
    ("asimddp", "DOTPROD"),
    ("fphp", "FP16"),
    ("asimdhp", "FP16"),
    ("i8mm", "I8MM"),
    ("sve2", "SVE2"),
    ("sve", "SVE"),
    ("bf16", "BF16"),
    ("crc32", "CRC32"),
    ("aes", "AES"),
    ("sha2", "SHA2"),
]

X86_FEATURE_MAP = [
    ("sse4_2", "SSE4.2"),
    ("avx", "AVX"),
    ("avx2", "AVX2"),
    ("avx512f", "AVX512"),
]

ELF_MACHINES = {
    3: "x86",
    40: "arm32",
    62: "x86_64",
    183: "arm64",
}

SUPPORTED_ARM64_ABIS = {"arm64-v8a", "aarch64"}
UNSUPPORTED_32BIT_ABIS = {"armeabi-v7a", "armeabi", "armv7l", "i386", "i686", "x86"}


class NodeState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.connected = False
        self.last_heartbeat: Optional[str] = None
        self.active_requests = 0
        self.completed_requests = 0
        self.failed_requests = 0
        self.last_tok_per_sec: Optional[float] = None
        self.last_error: Optional[str] = None
        self.last_exit_code: Optional[int] = None
        self.last_exit_reason: Optional[str] = None
        self.last_stderr_tail: Optional[str] = None
        self.auto_restart_allowed: bool = False
        self.user_stopped: bool = False
        self.runtime_phase: str = "stopped"
        self.active_model: Optional[str] = None
        self.active_model_path: Optional[str] = None
        self.active_threads: int = 0
        self.active_context: int = 0
        self.llama_running = False
        self.llama_proc: Optional[subprocess.Popen] = None
        self.llama_exe: Optional[str] = None
        self.llama_version: Optional[str] = None
        self.hardware: Dict[str, Any] = {}
        self.models_found: List[Dict[str, Any]] = []
        self.wake_lock_active = False
        self.paused_reason: Optional[str] = None
        self.restart_count = 0
        self.verified_models: Dict[str, Dict[str, Any]] = {}
        self.sha256_models: Dict[str, Dict[str, Any]] = {}
        self.model_states: Dict[str, str] = {}
        self.model_errors: Dict[str, str] = {}
        self.backend_diag_cache: Optional[Dict[str, Any]] = None
        self.backend_diag_ts: float = 0.0
        self.auth_error_logged: bool = False
        self.config_mtime: float = 0.0
        self.config_sig: Tuple[int, int] = (0, 0)
        self.hb_connected_logged: bool = False
        self.credential_auth_ok: Optional[bool] = None
        self.job_claim_auth_ok: Optional[bool] = None
        self.last_claim_ok_at: Optional[str] = None
        self.last_auth_error: Optional[str] = None
        self.last_auth_failure_at: Optional[str] = None
        self.instance_lock_fd: Optional[Any] = None
        self.supervised: bool = False
        self.supervisor_active: bool = False
        self.notification_active: bool = False
        self.last_notification_text: str = ""
        self.last_notification_ts: float = 0.0
        self.last_wake_refresh_ts: float = 0.0
        self.last_heartbeat_ok_at: Optional[str] = None
        self.last_heartbeat_ts: float = 0.0
        self.consecutive_hb_failures: int = 0
        self.cloud_backoff_sec: float = 0.0
        self.last_llama_health_ts: float = 0.0
        self.llama_health_failures: int = 0
        self.battery_cache: Optional[Dict[str, Any]] = None
        self.battery_cache_ts: float = 0.0
        self.models_cache_ts: float = 0.0
        self.models_dir_mtime: float = 0.0
        self.last_signal_received: Optional[int] = None
        self.agent_started_ts: float = 0.0
        self.active_job_id: Optional[str] = None
        self.active_job_tokens: int = 0
        self.active_job_started_ts: float = 0.0
        self.pending_completions_count: int = 0
        self.last_http_status: Optional[int] = None
        self.consecutive_net_errors: int = 0
        self.notif_fail_count: int = 0
        self.notif_next_retry_ts: float = 0.0


STATE = NodeState()


def _record_lifecycle_event(event: str, details: Optional[Dict[str, Any]] = None) -> None:
    """Append a redacted, bounded lifecycle event for honest background-stop diagnostics."""
    try:
        LOGS_DIR.mkdir(parents=True, exist_ok=True)
        if LIFECYCLE_LOG_PATH.exists() and LIFECYCLE_LOG_PATH.stat().st_size > 256 * 1024:
            prev = LOGS_DIR / "lifecycle_events.jsonl.prev"
            LIFECYCLE_LOG_PATH.replace(prev)
        rec: Dict[str, Any] = {"ts": _utc_iso(), "event": event, "pid": os.getpid()}
        if details:
            clean_d: Dict[str, Any] = {}
            for k, v in details.items():
                if isinstance(v, str):
                    clean_d[k] = _redact_secrets(v)[:300]
                elif isinstance(v, (int, float, bool)) or v is None:
                    clean_d[k] = v
                else:
                    clean_d[k] = _redact_secrets(str(v))[:200]
            rec.update(clean_d)
        with open(LIFECYCLE_LOG_PATH, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(rec) + "\n")
    except Exception:
        pass


def _read_recent_lifecycle_events(limit: int = 10) -> List[Dict[str, Any]]:
    events: List[Dict[str, Any]] = []
    try:
        if LIFECYCLE_LOG_PATH.exists():
            lines = LIFECYCLE_LOG_PATH.read_text(encoding="utf-8", errors="ignore").splitlines()
            for line in lines[-max(1, min(50, limit)):]:
                try:
                    obj = json.loads(line)
                    if isinstance(obj, dict):
                        events.append(obj)
                except Exception:
                    continue
    except Exception:
        pass
    return events


def _mark_stop_flag(reason: str = "user_stop") -> None:
    try:
        LOGS_DIR.mkdir(parents=True, exist_ok=True)
        STOP_FLAG_PATH.write_text(json.dumps({"reason": reason, "ts": _utc_iso()}) + "\n", encoding="utf-8")
    except Exception:
        pass


def _clear_stop_flag() -> None:
    try:
        STOP_FLAG_PATH.unlink(missing_ok=True)
    except Exception:
        pass


def _stop_flag_present() -> bool:
    try:
        return STOP_FLAG_PATH.exists()
    except Exception:
        return False


class _SafeStream:
    """Wrap stdout/stderr so detached Termux terminals never crash the agent with BrokenPipeError/EIO."""

    def __init__(self, stream: Any) -> None:
        self._stream = stream

    def write(self, data: str) -> int:
        try:
            return self._stream.write(data)
        except Exception:
            return len(data)

    def flush(self) -> None:
        try:
            self._stream.flush()
        except Exception:
            pass

    def isatty(self) -> bool:
        try:
            return bool(self._stream.isatty())
        except Exception:
            return False

    def __getattr__(self, name: str) -> Any:
        return getattr(self._stream, name)


def _install_safe_stdio() -> None:
    if not isinstance(sys.stdout, _SafeStream):
        sys.stdout = _SafeStream(sys.stdout)  # type: ignore[assignment]
    if not isinstance(sys.stderr, _SafeStream):
        sys.stderr = _SafeStream(sys.stderr)  # type: ignore[assignment]


def _write_pid_file(path: Path, pid: int) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(f"{int(pid)}\n", encoding="utf-8")
        tmp.replace(path)
    except Exception:
        pass


def _remove_pid_file(path: Path, expected_pid: Optional[int] = None) -> None:
    try:
        if not path.exists():
            return
        if expected_pid is not None:
            raw = path.read_text(encoding="utf-8", errors="ignore").strip()
            if raw.isdigit() and int(raw) != int(expected_pid):
                return
        path.unlink(missing_ok=True)
    except Exception:
        pass


def _read_pid_file(path: Path) -> Optional[int]:
    try:
        if not path.exists():
            return None
        raw = path.read_text(encoding="utf-8", errors="ignore").strip()
        return int(raw) if raw.isdigit() and int(raw) > 1 else None
    except Exception:
        return None


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except Exception:
        return False


def _pid_cmdline(pid: int) -> str:
    try:
        p = Path(f"/proc/{pid}/cmdline")
        if p.is_file():
            return p.read_bytes().replace(b"\x00", b" ").decode("utf-8", errors="ignore").strip()
    except Exception:
        pass
    try:
        res = subprocess.run(["ps", "-p", str(pid), "-o", "args="], capture_output=True, text=True, timeout=3)
        if res.returncode == 0:
            return res.stdout.strip()
    except Exception:
        pass
    return ""


def _terminate_pid(pid: int, timeout_sec: float = 5.0) -> bool:
    if pid <= 1 or pid == os.getpid() or not _pid_alive(pid):
        return False
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        return False
    except Exception:
        return False
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        if not _pid_alive(pid):
            return True
        time.sleep(0.15)
    try:
        os.kill(pid, signal.SIGKILL)
        time.sleep(0.25)
    except Exception:
        pass
    return not _pid_alive(pid)


def cleanup_orphan_llama_server(cfg: Dict[str, Any]) -> int:
    """Stop stale orphaned llama-server processes belonging to this node/port before starting fresh."""
    killed = 0
    saved_pid = _read_pid_file(LLAMA_PID_PATH)
    if saved_pid and saved_pid != os.getpid() and _pid_alive(saved_pid):
        cmd = _pid_cmdline(saved_pid)
        if "llama-server" in cmd:
            print(f"[RECOVERY] Stopping stale llama-server from pid file (pid={saved_pid})...")
            if _terminate_pid(saved_pid):
                killed += 1
        _remove_pid_file(LLAMA_PID_PATH, saved_pid)
    elif saved_pid:
        _remove_pid_file(LLAMA_PID_PATH, saved_pid)

    host = str(cfg.get("llama_host") or "127.0.0.1")
    port = int(cfg.get("llama_port") or 8089)
    if not _is_port_in_use(host, port):
        return killed

    exe_marker = str(BASE_DIR / "bin" / "llama-server")
    port_flag = f"--port {port}"
    proc_root = Path("/proc")
    if proc_root.is_dir():
        for entry in proc_root.iterdir():
            if not entry.name.isdigit():
                continue
            pid = int(entry.name)
            if pid <= 1 or pid == os.getpid():
                continue
            cmd = _pid_cmdline(pid)
            if "llama-server" not in cmd:
                continue
            if exe_marker in cmd or port_flag in cmd or f"--port={port}" in cmd:
                print(f"[RECOVERY] Stopping orphaned llama-server holding port {port} (pid={pid})...")
                if _terminate_pid(pid):
                    killed += 1
    return killed


def _utc_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _is_auth_failure_text(msg: Optional[str]) -> bool:
    if not msg:
        return False
    low = str(msg).lower()
    return (
        "http 401" in low
        or "node_auth_failed" in low
        or "invalid node_token" in low
        or "node token was rejected" in low
        or "unauthorized" in low
    )


def _is_connection_error_text(msg: Optional[str]) -> bool:
    if not msg:
        return False
    low = str(msg).lower()
    return any(k in low for k in (
        "connection error on",
        "timed out",
        "temporary failure",
        "connection abort",
        "errno 103",
        "errno 104",
        "connection reset",
        "broken pipe",
        "remote end closed",
        "unexpected_eof",
        "eof occurred",
    ))


def _is_transient_socket_error(exc: BaseException) -> bool:
    """Detect normal Android background/Doze/radio-handoff socket resets (e.g. Errno 103 ECONNABORTED)."""
    import errno as _errno
    transient_errnos = {
        _errno.ECONNABORTED,
        _errno.ECONNRESET,
        _errno.EPIPE,
        _errno.ETIMEDOUT,
        getattr(_errno, "ECONNREFUSED", 111),
        getattr(_errno, "EHOSTUNREACH", 113),
        getattr(_errno, "ENETUNREACH", 101),
    }
    err_no = getattr(exc, "errno", None)
    if err_no in transient_errnos:
        return True
    reason = getattr(exc, "reason", None)
    if reason is not None:
        r_no = getattr(reason, "errno", None)
        if r_no in transient_errnos:
            return True
    low = str(exc).lower()
    return any(k in low for k in (
        "errno 103",
        "errno 104",
        "errno 32",
        "software caused connection abort",
        "connection reset by peer",
        "broken pipe",
        "remote end closed",
        "timed out",
        "unexpected_eof",
        "eof occurred",
    ))


def _detect_termux_api_status() -> Dict[str, Any]:
    """Distinguish between the Termux CLI package (`termux-api`) and the Android companion APK (`com.termux.api`)."""
    cli_ok = bool(shutil.which("termux-notification"))
    pkg = "com.termux.api"
    is_android = (
        Path("/system/build.prop").exists()
        or bool(os.environ.get("TERMUX_VERSION"))
        or str(os.environ.get("PREFIX", "")).startswith("/data/data/com.termux")
    )
    app_status = "not_android"
    if is_android:
        app_status = "missing_or_unverified"
        try:
            if Path(f"/data/data/{pkg}").exists():
                app_status = "installed"
        except PermissionError:
            app_status = "unknown_visibility"
        except Exception:
            pass
        if app_status != "installed":
            for argv in (["cmd", "package", "path", pkg], ["pm", "path", pkg], ["pm", "list", "packages", pkg]):
                if not shutil.which(argv[0]):
                    continue
                try:
                    r = subprocess.run(argv, capture_output=True, text=True, timeout=3.0)
                    out = ((r.stdout or "") + "\n" + (r.stderr or "")).lower()
                    if f"package:{pkg}" in out or "package:/" in out:
                        app_status = "installed"
                        break
                    if any(k in out for k in ("permission", "securityexception", "denied")):
                        app_status = "unknown_visibility"
                except Exception:
                    continue
    return {"cli_installed": cli_ok, "app_status": app_status}


def _config_file_sig(path: Path) -> Tuple[int, int]:
    st = path.stat()
    mtime_ns = getattr(st, "st_mtime_ns", int(st.st_mtime * 1_000_000_000))
    return (int(mtime_ns), int(st.st_size))


def reload_node_token_if_changed(cfg: Dict[str, Any], force: bool = False) -> bool:
    """Reload rotated node_token from config.json when file changes or force=True (e.g. after HTTP 401)."""
    try:
        if not CONFIG_PATH.exists():
            return False
        sig = _config_file_sig(CONFIG_PATH)
        if not force and sig == STATE.config_sig:
            return False
        loaded = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        if not isinstance(loaded, dict):
            return False
        new_token = str(loaded.get("node_token") or "").strip()
        STATE.config_sig = sig
        STATE.config_mtime = float(CONFIG_PATH.stat().st_mtime)
        current = str(cfg.get("node_token") or "").strip()
        if not new_token:
            if current:
                cfg["node_token"] = ""
                STATE.credential_auth_ok = False
                STATE.job_claim_auth_ok = False
                STATE.connected = False
                STATE.last_auth_error = "node_token is empty in config.json"
                STATE.last_auth_failure_at = _utc_iso()
                _record_lifecycle_event("auth_token_cleared")
            return False
        ok, reason = _validate_node_token(new_token)
        if not ok:
            STATE.credential_auth_ok = False
            STATE.job_claim_auth_ok = False
            STATE.connected = False
            STATE.last_auth_error = f"Invalid node_token in config.json: {reason}"
            STATE.last_auth_failure_at = _utc_iso()
            _record_lifecycle_event("auth_token_invalid", {"reason": reason})
            return False
        if new_token != current:
            cfg["node_token"] = new_token
            STATE.auth_error_logged = False
            STATE.consecutive_hb_failures = 0
            STATE.cloud_backoff_sec = 0.0
            _wake_all_loops()
            _record_lifecycle_event("auth_token_reloaded")
            print("[AUTH] Reloaded updated node token from config.json (value hidden).")
            return True
    except Exception:
        pass
    return False


def select_startup_model(cfg: Dict[str, Any], models_dir: Path, hw: Dict[str, Any]) -> Optional[Path]:
    """Select the safest compatible startup GGUF without deleting or modifying any other model."""
    models_found = STATE.models_found or scan_models(models_dir, hw=hw)
    active_name = str(cfg.get("active_model_file") or "").strip()
    if active_name:
        cand = Path(active_name)
        if not cand.is_absolute():
            cand = models_dir / cand
        if cand.is_file():
            info = inspect_gguf(cand, hw=hw)
            if info.get("is_mmproj"):
                print(f"[BLOCKED] {cand.name} is a vision projector (mmproj), NOT a standalone text LLM!")
                sys.exit(1)
            fit = info.get("fit")
            if fit is None or fit.get("compatible", True):
                return cand
            print(
                f"[WARN] Configured active_model_file '{cand.name}' exceeds safe free physical RAM "
                f"({fit.get('label') or 'too large'}). Preserving it on disk and falling back to a smaller compatible model."
            )
        else:
            print(f"[WARN] Configured active_model_file '{active_name}' not found in {models_dir}; auto-selecting a compatible local model.")

    compat_models = [
        m for m in models_found
        if m.get("standalone_llm") and (m.get("fit") or {}).get("compatible")
    ]
    if compat_models:
        verified_map = STATE.verified_models or {}
        compat_models.sort(
            key=lambda m: (
                0 if m.get("filename") in verified_map else 1,
                float(m.get("size_bytes") or 0),
            )
        )
        chosen = Path(compat_models[0]["path"])
        print(
            f"[MODEL] Auto-selected '{chosen.name}' for startup "
            f"(verified={'yes' if chosen.name in verified_map else 'no'}, "
            f"all other models preserved in {models_dir})."
        )
        return chosen
    return None


def enforce_private_file_mode(path: Path) -> None:
    """Restrict sensitive config files to owner read/write (0600) on POSIX."""
    try:
        if path.exists() and os.name == "posix":
            mode = path.stat().st_mode & 0o777
            if mode & 0o077:
                os.chmod(path, 0o600)
    except Exception:
        pass


def load_config() -> Dict[str, Any]:
    cfg = dict(DEFAULT_CONFIG)
    if CONFIG_PATH.exists():
        enforce_private_file_mode(CONFIG_PATH)
        try:
            loaded = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                cfg.update(loaded)
        except Exception as exc:
            print(f"[WARN] Failed reading config.json: {exc}")
    env_map = {
        "HAMBAK_SERVER_URL": "server_url",
        "HAMBAK_NODE_TOKEN": "node_token",
        "HAMBAK_MODELS_DIR": "models_dir",
        "HAMBAK_LLAMA_SERVER_PATH": "llama_server_path",
        "HAMBAK_ACTIVE_MODEL": "active_model_file",
    }
    for env_key, cfg_key in env_map.items():
        val = os.environ.get(env_key, "").strip()
        if val:
            cfg[cfg_key] = val
    env_ctx = os.environ.get("HAMBAK_CONTEXT_SIZE", "").strip()
    if env_ctx.isdigit():
        cfg["context_size"] = max(512, min(16384, int(env_ctx)))
    env_thr = os.environ.get("HAMBAK_CPU_THREADS", "").strip()
    if env_thr.isdigit():
        cfg["cpu_threads"] = max(1, min(16, int(env_thr)))
    return cfg


def load_verified_models() -> Dict[str, Dict[str, Any]]:
    if VERIFIED_MODELS_PATH.exists():
        try:
            data = json.loads(VERIFIED_MODELS_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def load_sha256_models() -> Dict[str, Dict[str, Any]]:
    if SHA256_MODELS_PATH.exists():
        try:
            data = json.loads(SHA256_MODELS_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def mark_model_sha256_verified(filename: str, sha256_hex: str, size_bytes: int) -> None:
    with STATE.lock:
        STATE.sha256_models[filename] = {
            "sha256": sha256_hex.lower(),
            "size_bytes": int(size_bytes),
            "verified_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        snapshot = dict(STATE.sha256_models)
    try:
        SHA256_MODELS_PATH.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")
    except Exception:
        pass


def mark_model_inference_verified(filename: str, tps: float, latency_ms: int) -> None:
    with STATE.lock:
        STATE.verified_models[filename] = {
            "verified_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "tok_per_sec": round(tps, 2),
            "latency_ms": int(latency_ms),
            "runtime_version": STATE.llama_version or VERSION,
        }
        snapshot = dict(STATE.verified_models)
    try:
        VERIFIED_MODELS_PATH.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")
    except Exception:
        pass


def append_local_chat_history(prompt: str, reply: str, model: str, tps: float, latency_ms: int) -> None:
    items: List[Dict[str, Any]] = []
    if HISTORY_PATH.exists():
        try:
            loaded = json.loads(HISTORY_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                items = loaded
        except Exception:
            items = []
    items.append({
        "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "model": model,
        "prompt": prompt[:4000],
        "reply": reply[:12000],
        "tokens_per_sec": tps,
        "latency_ms": latency_ms,
        "mode": "offline_local",
    })
    items = items[-50:]
    try:
        HISTORY_PATH.write_text(json.dumps(items, indent=2) + "\n", encoding="utf-8")
        enforce_private_file_mode(HISTORY_PATH)
    except Exception:
        pass


def _run_cmd(args: List[str], timeout: float = 3.0) -> str:
    try:
        out = subprocess.check_output(args, stderr=subprocess.DEVNULL, timeout=timeout)
        return out.decode("utf-8", errors="ignore").strip()
    except Exception:
        return ""


def getprop(name: str) -> str:
    if not shutil.which("getprop"):
        return ""
    return _run_cmd(["getprop", name], timeout=2.0)


def is_android_env() -> bool:
    prefix = os.environ.get("PREFIX", "").lower()
    return bool(
        "com.termux" in prefix
        or os.environ.get("ANDROID_ROOT")
        or os.environ.get("ANDROID_DATA")
        or getprop("ro.build.version.release")
    )


def get_memory_info_gb() -> Tuple[Optional[float], Optional[float], Optional[float]]:
    """Return (physical_total_gb, physical_available_gb, swap_total_gb).
    Extended/virtual RAM (MemFusion, RAM Plus, Memory Extension, DRE) appears
    as swap/zram and MUST NOT be counted as physical RAM for GGUF sizing.
    """
    mem_total = mem_avail = swap_total = None
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as fh:
            for line in fh:
                parts = line.split()
                if len(parts) < 2 or not parts[1].isdigit():
                    continue
                kb = int(parts[1])
                if line.startswith("MemTotal:"):
                    mem_total = round(kb / (1024**2), 2)
                elif line.startswith("MemAvailable:"):
                    mem_avail = round(kb / (1024**2), 2)
                elif line.startswith("SwapTotal:"):
                    swap_total = round(kb / (1024**2), 2)
    except Exception:
        pass
    return mem_total, mem_avail, swap_total


def detect_cpu_arch_and_features(machine: str) -> Tuple[str, List[str]]:
    m = (machine or "").lower()
    is_arm = m in ("aarch64", "arm64", "arm64-v8a", "armv8l", "armv7l") or m.startswith("arm")
    feats: List[str] = []
    seen = set()
    try:
        text = Path("/proc/cpuinfo").read_text(encoding="utf-8", errors="ignore").lower()
        tokens = set(re.findall(r"[a-z0-9_]+", text))
        table = ARM_FEATURE_MAP if is_arm else X86_FEATURE_MAP
        for raw, label in table:
            if raw in tokens and label not in seen:
                seen.add(label)
                feats.append(label)
    except Exception:
        pass
    if m in ("aarch64", "arm64", "arm64-v8a"):
        arch = "arm64"
    elif m in ("x86_64", "amd64"):
        arch = "x86_64"
    elif is_arm:
        arch = "arm32"
    else:
        arch = m or "unknown"
    return arch, feats


def detect_soc_from_cpuinfo() -> str:
    try:
        for line in Path("/proc/cpuinfo").read_text(encoding="utf-8", errors="ignore").splitlines():
            low = line.lower()
            if low.startswith("hardware") or low.startswith("model name"):
                parts = line.split(":", 1)
                if len(parts) == 2 and parts[1].strip():
                    return parts[1].strip()[:80]
    except Exception:
        pass
    return ""


def detect_form_factor() -> str:
    chars = getprop("ro.build.characteristics").lower()
    if "tablet" in chars:
        return "tablet"
    if "tv" in chars:
        return "android_tv"
    if "watch" in chars:
        return "wear_os"
    if is_android_env():
        return "phone"
    return "linux_host"


def detect_thermal_and_battery(use_cache: bool = False) -> Dict[str, Any]:
    now_ts = time.time()
    if use_cache and STATE.battery_cache is not None and (now_ts - STATE.battery_cache_ts) < 45.0:
        return dict(STATE.battery_cache)
    out: Dict[str, Any] = {
        "battery_pct": None,
        "charging": None,
        "thermal_c": None,
        "thermal_status": "unknown",
    }
    if shutil.which("termux-battery-status"):
        raw = _run_cmd(["termux-battery-status"], timeout=1.5)
        if raw:
            try:
                data = json.loads(raw)
                if isinstance(data, dict):
                    pct = data.get("percentage")
                    if isinstance(pct, (int, float)):
                        out["battery_pct"] = int(max(0, min(100, pct)))
                    status = str(data.get("status") or "").upper()
                    plugged = str(data.get("plugged") or "").upper()
                    out["charging"] = status == "CHARGING" or (plugged not in ("", "UNPLUGGED", "NONE"))
                    temp = data.get("temperature")
                    if isinstance(temp, (int, float)):
                        out["thermal_c"] = round(float(temp), 1)
            except Exception:
                pass
    if out["thermal_c"] is None:
        best_c: Optional[float] = None
        thermal_root = Path("/sys/class/thermal")
        if thermal_root.is_dir():
            for tz in sorted(thermal_root.glob("thermal_zone*/temp"))[:16]:
                try:
                    raw = tz.read_text(encoding="utf-8", errors="ignore").strip()
                    if not raw or not re.match(r"^-?\d+$", raw):
                        continue
                    val = float(raw)
                    c = val / 1000.0 if abs(val) > 200 else val
                    if 5.0 <= c <= 110.0 and (best_c is None or c > best_c):
                        best_c = c
                except Exception:
                    continue
        if best_c is not None:
            out["thermal_c"] = round(best_c, 1)
    tc = out["thermal_c"]
    if tc is not None:
        if tc >= 48.0:
            out["thermal_status"] = "hot_throttle_risk"
        elif tc >= 40.0:
            out["thermal_status"] = "warm"
        else:
            out["thermal_status"] = "cool"
    STATE.battery_cache = dict(out)
    STATE.battery_cache_ts = now_ts
    return out


def detect_cpu_load_pct() -> Optional[float]:
    try:
        if hasattr(os, "getloadavg"):
            load1 = os.getloadavg()[0]
            cores = max(1, os.cpu_count() or 1)
            return round(min(100.0, max(0.0, (load1 / cores) * 100.0)), 1)
    except Exception:
        pass
    return None


def compute_recommended_tier(ram_total_gb: Optional[float]) -> Dict[str, Any]:
    """Recommend GGUF sizes dynamically from PHYSICAL RAM only (no arbitrary hard ceiling)."""
    if ram_total_gb is None:
        return {
            "tier": "Unknown RAM",
            "max_safe_gguf_gb": 0.8,
            "recommended": "SmolLM2 135M–360M Q4_K_M",
            "recommended_context": 1024,
            "recommended_max_tokens": 256,
        }
    if ram_total_gb < 2.5:
        return {
            "tier": "Below Minimum (<2.5 GB physical RAM)",
            "max_safe_gguf_gb": 0.0,
            "recommended": "Use Always-On Server from Studio",
            "recommended_context": 512,
            "recommended_max_tokens": 128,
        }
    # Dynamic headroom budget: leave ~2.2-3.5 GB for Android OS, WebView & KV cache
    reserve_gb = 2.1 if ram_total_gb < 5.0 else (2.8 if ram_total_gb < 9.0 else 4.0)
    safe_gguf_gb = round(max(0.4, (ram_total_gb - reserve_gb) * 0.72), 2)
    if ram_total_gb < 4.5:
        return {
            "tier": "Entry (3–4 GB physical RAM)",
            "max_safe_gguf_gb": safe_gguf_gb,
            "recommended": "135M–1B Q4_K_M / Q2_K",
            "recommended_context": 1024,
            "recommended_max_tokens": 256,
        }
    if ram_total_gb < 6.8:
        return {
            "tier": "Mid (6 GB physical RAM)",
            "max_safe_gguf_gb": safe_gguf_gb,
            "recommended": "1B–3B Q4_K_M",
            "recommended_context": 2048,
            "recommended_max_tokens": 384,
        }
    if ram_total_gb < 10.5:
        return {
            "tier": "Upper-Mid (8 GB physical RAM)",
            "max_safe_gguf_gb": safe_gguf_gb,
            "recommended": "1.5B–3B Q4_K_M sweet spot; 4B Q4 tight",
            "recommended_context": 2048,
            "recommended_max_tokens": 384,
        }
    if ram_total_gb < 14.5:
        return {
            "tier": "High (12 GB physical RAM)",
            "max_safe_gguf_gb": safe_gguf_gb,
            "recommended": "3B–7B Q4_K_M (monitor thermals)",
            "recommended_context": 4096,
            "recommended_max_tokens": 512,
        }
    return {
        "tier": f"High-Memory ({ram_total_gb:.0f} GB physical RAM)",
        "max_safe_gguf_gb": safe_gguf_gb,
        "recommended": "Sized dynamically to available physical RAM & KV cache",
        "recommended_context": 4096,
        "recommended_max_tokens": 512,
    }


def recommended_thread_count(cores: int) -> int:
    if cores >= 10:
        return 6
    if cores >= 6:
        return 4
    if cores >= 4:
        return max(2, cores - 1)
    return max(1, cores)


def select_llama_build_profile(abi: str, cpu_arch: str, cpu_features: List[str]) -> Dict[str, Any]:
    abi_l = (abi or "").lower()
    feats = set(f.upper() for f in cpu_features)
    if cpu_arch == "arm64" or abi_l in SUPPORTED_ARM64_ABIS:
        if "I8MM" in feats and "DOTPROD" in feats and "FP16" in feats:
            return {
                "profile_id": "android-arm64-v8.4-i8mm-dotprod-fp16",
                "label": "ARM64 fast (DOTPROD + FP16 + I8MM)",
                "march_flag": "-march=armv8.2-a+dotprod+fp16+i8mm",
                "fallback_profile_id": "android-arm64-v8.2-dotprod-fp16",
                "supported": True,
            }
        if "DOTPROD" in feats and "FP16" in feats:
            return {
                "profile_id": "android-arm64-v8.2-dotprod-fp16",
                "label": "ARM64 accelerated (DOTPROD + FP16)",
                "march_flag": "-march=armv8.2-a+dotprod+fp16",
                "fallback_profile_id": "android-arm64-v8.0-neon",
                "supported": True,
            }
        if "DOTPROD" in feats:
            return {
                "profile_id": "android-arm64-v8.0-neon",
                "label": "ARM64 portable baseline (DOTPROD host using NEON baseline)",
                "march_flag": "-march=armv8-a+simd",
                "fallback_profile_id": "",
                "supported": True,
            }
        return {
            "profile_id": "android-arm64-v8.0-neon",
            "label": "ARM64 portable baseline (NEON/ASIMD)",
            "march_flag": "-march=armv8-a+simd",
            "fallback_profile_id": "",
            "supported": True,
        }
    if cpu_arch == "x86_64" and not is_android_env():
        return {
            "profile_id": "linux-x86_64-host",
            "label": "Linux x86_64 (non-Android test host)",
            "march_flag": "",
            "fallback_profile_id": "",
            "supported": True,
        }
    return {
        "profile_id": "unsupported",
        "label": f"Unsupported ABI/architecture ({abi or cpu_arch})",
        "march_flag": "",
        "fallback_profile_id": "",
        "supported": False,
    }


def evaluate_compatibility(hw: Dict[str, Any]) -> Dict[str, Any]:
    reasons_block: List[str] = []
    reasons_warn: List[str] = []
    reasons_info: List[str] = []
    android_env = is_android_env()
    abi = str(hw.get("abi") or "").lower()
    cpu_arch = str(hw.get("cpu_arch") or "").lower()
    sdk_int = hw.get("sdk_int")
    ram_total = hw.get("ram_total_gb")
    disk_free = hw.get("disk_free_gb")
    form = str(hw.get("form_factor") or "")

    if android_env and (abi in UNSUPPORTED_32BIT_ABIS or cpu_arch in ("arm32", "x86")):
        reasons_block.append(f"32-bit or non-ARM64 Android ABI detected ('{abi or cpu_arch}'). ARM64 (arm64-v8a / aarch64) is required.")
    elif android_env and cpu_arch != "arm64" and abi not in SUPPORTED_ARM64_ABIS:
        reasons_block.append(f"Unsupported Android CPU architecture ('{abi or cpu_arch}'). Expected arm64-v8a / aarch64.")
    if form == "wear_os":
        reasons_block.append("Wear OS watches lack sufficient RAM, cooling, and battery for local llama.cpp.")
    if isinstance(sdk_int, int):
        if sdk_int < 24:
            reasons_block.append(f"Android SDK {sdk_int} (<24 / Android 7.0) is unsupported.")
        elif sdk_int < 26:
            reasons_warn.append(f"Android SDK {sdk_int} (Android 7.x) is minimum only; Android 8.0+ (SDK 26+) recommended.")
    if isinstance(ram_total, (int, float)):
        if ram_total < 2.5:
            reasons_block.append(f"Physical RAM is {ram_total:.2f} GB (<2.5 GB minimum).")
        elif ram_total < 4.5:
            reasons_warn.append(f"Physical RAM is {ram_total:.2f} GB — limited to ultra-tiny models (135M–1B).")
    if isinstance(disk_free, (int, float)):
        if disk_free < 2.0:
            reasons_block.append(f"Free storage is {disk_free:.2f} GB (<2.0 GB minimum).")
        elif disk_free < 5.0:
            reasons_warn.append(f"Free storage is {disk_free:.2f} GB — enough for 1 small model only.")
    if str(hw.get("thermal_status")) == "hot_throttle_risk":
        reasons_warn.append(f"Device temperature is high ({hw.get('thermal_c')}°C).")
    if hw.get("swap_total_gb"):
        reasons_info.append(f"Detected {hw['swap_total_gb']:.1f} GB swap/extended RAM — excluded from model sizing.")

    status = "unsupported" if reasons_block else ("limited" if reasons_warn else "supported")
    return {"status": status, "can_install": status != "unsupported", "blockers": reasons_block, "warnings": reasons_warn, "notes": reasons_info}


def probe_hardware(models_dir: Path, cfg: Optional[Dict[str, Any]] = None, fast_cache: bool = False) -> Dict[str, Any]:
    ram_total, ram_free, swap_total = get_memory_info_gb()
    disk_free_gb = storage_total_gb = None
    try:
        target = models_dir if models_dir.exists() else BASE_DIR
        usage = shutil.disk_usage(str(target))
        disk_free_gb = round(usage.free / (1024**3), 2)
        storage_total_gb = round(usage.total / (1024**3), 2)
    except Exception:
        pass
    machine = platform.machine()
    abi = getprop("ro.product.cpu.abi") or machine
    abi_list_raw = getprop("ro.product.cpu.abilist")
    supported_abis = [x.strip() for x in abi_list_raw.split(",") if x.strip()] if abi_list_raw else ([abi] if abi else [])
    cpu_arch, cpu_features = detect_cpu_arch_and_features(abi if abi in SUPPORTED_ARM64_ABIS else machine)
    android_ver = getprop("ro.build.version.release")
    sdk_raw = getprop("ro.build.version.sdk")
    sdk_int = int(sdk_raw) if sdk_raw.isdigit() else None
    manufacturer = getprop("ro.product.manufacturer")
    model = getprop("ro.product.model")
    device_model = " ".join(p for p in [manufacturer, model] if p).strip()[:96] or None
    soc_model = getprop("ro.soc.model") or getprop("ro.hardware") or detect_soc_from_cpuinfo() or None
    cores = os.cpu_count() or 1
    form_factor = detect_form_factor()
    power = detect_thermal_and_battery(use_cache=fast_cache)
    tier = compute_recommended_tier(ram_total)
    build_profile = select_llama_build_profile(abi, cpu_arch, cpu_features)
    os_label = f"Android {android_ver} (Termux)" if android_ver else (
        f"Android Termux ({platform.platform()})" if is_android_env() else platform.platform()
    )
    hw: Dict[str, Any] = {
        "os": os_label,
        "os_platform": os_label,
        "machine": machine,
        "abi": abi,
        "supported_abis": supported_abis,
        "cpu_arch": cpu_arch,
        "form_factor": form_factor,
        "device_class": "android_local",
        "is_always_on": False,
        "device_model": device_model,
        "soc_model": soc_model,
        "android_version": android_ver or None,
        "sdk_int": sdk_int,
        "cpu_cores": cores,
        "cpu_features": cpu_features,
        "cpu_load_pct": detect_cpu_load_pct(),
        "ram_total_gb": ram_total,
        "ram_free_gb": ram_free,
        "swap_total_gb": swap_total,
        "disk_free_gb": disk_free_gb,
        "storage_total_gb": storage_total_gb,
        "battery_pct": power.get("battery_pct"),
        "charging": power.get("charging"),
        "thermal_c": power.get("thermal_c"),
        "thermal_status": power.get("thermal_status"),
        "inference_engine": f"llama.cpp ({build_profile['label']})",
        "build_profile": build_profile,
        "runtime": "llama.cpp_arm64" if cpu_arch == "arm64" else f"llama.cpp_{cpu_arch}",
        "recommended_tier": tier["tier"],
        "recommended_models": tier["recommended"],
        "recommended_context": tier["recommended_context"],
        "recommended_max_tokens": tier["recommended_max_tokens"],
        "max_safe_gguf_gb": tier["max_safe_gguf_gb"],
        "recommended_threads": recommended_thread_count(cores),
        "last_tok_per_sec": STATE.last_tok_per_sec,
        "wake_lock_active": STATE.wake_lock_active,
        "paused_reason": STATE.paused_reason,
    }
    hw["compatibility"] = evaluate_compatibility(hw)
    return hw


def _read_gguf_str(fh, max_bytes: int = 4096) -> Optional[str]:
    raw_len = fh.read(8)
    if len(raw_len) < 8:
        return None
    length = struct.unpack("<Q", raw_len)[0]
    if length > 32 * 1024 * 1024:
        return None
    if length > max_bytes:
        head = fh.read(max_bytes)
        fh.seek(length - max_bytes, os.SEEK_CUR)
        return head.decode("utf-8", errors="ignore")
    return fh.read(length).decode("utf-8", errors="ignore")


def _skip_gguf_val(fh, vtype: int) -> Any:
    sizes = {0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8}
    if vtype == 8:
        return _read_gguf_str(fh)
    if vtype == 9:
        et_raw = fh.read(4)
        cnt_raw = fh.read(8)
        if len(et_raw) < 4 or len(cnt_raw) < 8:
            return None
        et = struct.unpack("<I", et_raw)[0]
        cnt = struct.unpack("<Q", cnt_raw)[0]
        if et in sizes:
            fh.seek(cnt * sizes[et], os.SEEK_CUR)
            return "[array]"
        if et == 8:
            for _ in range(min(cnt, 100000)):
                _read_gguf_str(fh, 1024)
            return "[str_array]"
        return None
    sz = sizes.get(vtype)
    if not sz:
        return None
    data = fh.read(sz)
    if len(data) < sz:
        return None
    if vtype == 4:
        return struct.unpack("<I", data)[0]
    if vtype == 5:
        return struct.unpack("<i", data)[0]
    if vtype == 7:
        return data[0] != 0
    return "[scalar]"


def estimate_kv_cache_mb(ctx: int, size_bytes: int, quant: Optional[str]) -> int:
    """Rough conservative KV cache + compute buffer overhead estimate."""
    # Smaller models (<1 GB) need ~90-220 MB overhead at 2k ctx; larger models scale with ctx
    base_buf = 180 if size_bytes < 1.2 * (1024**3) else 320
    per_1k_ctx = 64 if size_bytes < 2.0 * (1024**3) else (128 if size_bytes < 5.0 * (1024**3) else 256)
    return int(base_buf + (ctx / 1024.0) * per_1k_ctx)


KNOWN_LLAMA_CPP_ARCHS = {
    "llama", "qwen", "qwen2", "qwen2moe", "qwen2vl", "qwen3", "qwen3moe",
    "mistral", "mixtral", "gemma", "gemma2", "gemma3", "deepseek", "deepseek2",
    "phi2", "phi3", "starcoder", "starcoder2", "codellama", "olmo", "olmo2",
    "granite", "internlm2", "command-r", "mpt", "falcon", "baichuan", "chatglm",
    "bloom", "gpt2", "gptneox", "stablelm", "smollm", "minicpm", "yi", "orion",
    "persimmon", "refact", "plamo", "dbrx", "arctic", "nemotron", "exaone",
}

UNSUPPORTED_QUANT_PREFIXES = ("TQ1_", "TQ2_", "UNKNOWN")


def evaluate_model_fit(
    size_bytes: int,
    ram_total_gb: Optional[float],
    ram_free_gb: Optional[float],
    ctx: int,
    is_mmproj: bool,
    quant: Optional[str] = None,
    arch: Optional[str] = None,
    is_gguf: bool = True,
    backend_available: bool = True,
    disk_free_gb: Optional[float] = None,
    load_failed_msg: Optional[str] = None,
) -> Dict[str, Any]:
    """Classify any GGUF dynamically by hardware resources & metadata (zero hardcoded size ceiling)."""
    if not is_gguf:
        return {
            "label": "INVALID FORMAT",
            "compatible": False,
            "compatibility_code": "unsupported_format_or_quant",
            "compatibility_reason": "File is not a valid GGUF model (bad header magic).",
            "estimated_ram_mb": 0,
            "kv_cache_mb": 0,
        }
    if is_mmproj:
        return {
            "label": "MMPROJ (projector)",
            "compatible": False,
            "compatibility_code": "unsupported_format_or_quant",
            "compatibility_reason": "Vision projector (mmproj), not a standalone text LLM.",
            "estimated_ram_mb": 0,
            "kv_cache_mb": 0,
        }
    arch_l = (arch or "").strip().lower()
    if arch_l and arch_l not in KNOWN_LLAMA_CPP_ARCHS and arch_l not in ("clip", "mmproj"):
        return {
            "label": f"UNSUPPORTED ARCH ({arch_l})",
            "compatible": False,
            "compatibility_code": "unsupported_architecture",
            "compatibility_reason": f"GGUF architecture '{arch_l}' is not confirmed supported by this llama.cpp build.",
            "estimated_ram_mb": 0,
            "kv_cache_mb": 0,
        }
    quant_u = (quant or "").strip().upper()
    if quant_u and any(quant_u.startswith(p) for p in UNSUPPORTED_QUANT_PREFIXES):
        return {
            "label": f"UNSUPPORTED QUANT ({quant_u})",
            "compatible": False,
            "compatibility_code": "unsupported_format_or_quant",
            "compatibility_reason": f"Quantization '{quant_u}' is not supported by this runtime build.",
            "estimated_ram_mb": 0,
            "kv_cache_mb": 0,
        }
    if not backend_available:
        return {
            "label": "BACKEND UNAVAILABLE",
            "compatible": False,
            "compatibility_code": "backend_unavailable",
            "compatibility_reason": "No runnable llama.cpp compute backend is available on this device.",
            "estimated_ram_mb": 0,
            "kv_cache_mb": 0,
        }
    kv_mb = estimate_kv_cache_mb(ctx, size_bytes, quant)
    weights_mb = size_bytes / (1024**2)
    est_total_mb = int(weights_mb * 1.12 + kv_mb)
    if disk_free_gb is not None and size_bytes <= 0 and disk_free_gb < 1.0:
        return {
            "label": "LOW STORAGE",
            "compatible": False,
            "compatibility_code": "insufficient_storage",
            "compatibility_reason": f"Only {disk_free_gb:.1f} GB free storage remaining.",
            "estimated_ram_mb": est_total_mb,
            "kv_cache_mb": kv_mb,
        }
    if load_failed_msg:
        return {
            "label": "LOAD FAILED",
            "compatible": False,
            "compatibility_code": "model_load_failed",
            "compatibility_reason": _redact_secrets(load_failed_msg)[:200],
            "estimated_ram_mb": est_total_mb,
            "kv_cache_mb": kv_mb,
        }
    if ram_total_gb is None:
        return {
            "label": "CHECK RAM",
            "compatible": True,
            "compatibility_code": "supported_ready",
            "compatibility_reason": "GGUF is valid; physical RAM could not be detected precisely.",
            "estimated_ram_mb": est_total_mb,
            "kv_cache_mb": kv_mb,
        }
    tier = compute_recommended_tier(ram_total_gb)
    max_safe_mb = float(tier["max_safe_gguf_gb"]) * 1024.0
    if max_safe_mb <= 0 or weights_mb > max_safe_mb * 1.25:
        label = "INSUFFICIENT RAM (device total)"
        compatible = False
        code = "supported_insufficient_memory"
        reason = (
            f"Supported GGUF ({round(weights_mb)} MB, est. {est_total_mb} MB RAM), "
            f"but exceeds safe budget ({round(max_safe_mb)} MB) for {ram_total_gb:.1f} GB physical RAM."
        )
    elif ram_free_gb is not None and ram_free_gb * 1024 < est_total_mb * 0.90:
        label = "INSUFFICIENT FREE RAM"
        compatible = False
        code = "supported_insufficient_memory"
        reason = (
            f"Supported GGUF (est. {est_total_mb} MB RAM needed), "
            f"but only {ram_free_gb:.1f} GB physical RAM is free right now — close background apps or use a higher-RAM device."
        )
    elif weights_mb <= max_safe_mb * 0.72 and (ram_free_gb is None or ram_free_gb * 1024 >= est_total_mb + 512):
        label = "FIT (recommended)"
        compatible = True
        code = "supported_ready"
        reason = f"Supported and ready (~{est_total_mb} MB est. RAM incl. {kv_mb} MB KV cache)."
    elif weights_mb <= max_safe_mb:
        label = "TIGHT (close apps)"
        compatible = True
        code = "supported_ready"
        reason = f"Supported with tight headroom (~{est_total_mb} MB est. RAM) — close background apps for stability."
    else:
        label = "INSUFFICIENT RAM (headroom)"
        compatible = False
        code = "supported_insufficient_memory"
        reason = (
            f"Supported GGUF ({round(weights_mb)} MB), "
            f"currently above safe headroom on {ram_total_gb:.1f} GB physical RAM (extended RAM ignored)."
        )
    return {
        "label": label,
        "compatible": compatible,
        "compatibility_code": code,
        "compatibility_reason": reason,
        "estimated_ram_mb": est_total_mb,
        "kv_cache_mb": kv_mb,
    }


def inspect_gguf(path: Path, hw: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    size_bytes = path.stat().st_size if path.exists() else 0
    info: Dict[str, Any] = {
        "filename": path.name,
        "path": str(path),
        "size_bytes": size_bytes,
        "size_mb": round(size_bytes / (1024**2), 1),
        "is_gguf": False,
        "architecture": None,
        "quantization": None,
        "context_length": None,
        "is_mmproj": False,
        "standalone_llm": False,
        "lifecycle_state": "unsupported",
    }
    try:
        with open(path, "rb") as fh:
            if fh.read(4) != b"GGUF":
                return info
            info["is_gguf"] = True
            info["gguf_version"] = struct.unpack("<I", fh.read(4))[0]
            _tensors = struct.unpack("<Q", fh.read(8))[0]
            kv_count = struct.unpack("<Q", fh.read(8))[0]
            kv: Dict[str, Any] = {}
            for _ in range(min(kv_count, 96)):
                key = _read_gguf_str(fh, 256)
                if not key:
                    break
                vt_raw = fh.read(4)
                if len(vt_raw) < 4:
                    break
                vt = struct.unpack("<I", vt_raw)[0]
                val = _skip_gguf_val(fh, vt)
                if key in (
                    "general.architecture", "general.name", "general.file_type",
                    "general.type", "general.size_label", "clip.projector_type",
                    "clip.has_vision_encoder",
                ) or key.endswith(".context_length"):
                    kv[key] = val
            arch = str(kv.get("general.architecture") or "").lower()
            info["architecture"] = arch or None
            if kv.get("general.size_label"):
                info["size_label"] = str(kv["general.size_label"])
            ft = kv.get("general.file_type")
            if isinstance(ft, int):
                info["quantization"] = FILE_TYPES.get(ft, f"FT_{ft}")
            for k, v in kv.items():
                if k.endswith(".context_length") and isinstance(v, int):
                    info["context_length"] = v
                    break
            lower = (path.name + " " + str(kv.get("general.name") or "") + " " + arch).lower()
            is_mmproj = arch in ("clip", "mmproj", "vision") or "mmproj" in lower or bool(kv.get("clip.has_vision_encoder"))
            info["is_mmproj"] = is_mmproj
            info["standalone_llm"] = not is_mmproj and bool(arch)
    except Exception as exc:
        info["error"] = str(exc)

    # Evaluate accurate 7-state compatibility & lifecycle (never conflate low free RAM with unsupported arch!)
    ram_total = hw.get("ram_total_gb") if hw else None
    ram_free = hw.get("ram_free_gb") if hw else None
    disk_free = hw.get("disk_free_gb") if hw else None
    ctx = int(hw.get("recommended_context") or 1024) if hw else 1024
    if info.get("context_length"):
        ctx = min(ctx, int(info["context_length"]))
    bdiag = STATE.backend_diag_cache
    backend_ok = True if bdiag is None else bool(bdiag.get("overall_ok", True))
    load_err = STATE.model_errors.get(path.name) if STATE.model_states.get(path.name) == "failed" else None
    fit = evaluate_model_fit(
        size_bytes,
        ram_total,
        ram_free,
        ctx,
        bool(info["is_mmproj"]),
        info.get("quantization"),
        arch=info.get("architecture"),
        is_gguf=bool(info["is_gguf"]),
        backend_available=backend_ok,
        disk_free_gb=disk_free,
        load_failed_msg=load_err,
    )
    info["fit"] = fit

    sha_rec = STATE.sha256_models.get(path.name)
    sha_ok = bool(sha_rec and int(sha_rec.get("size_bytes") or 0) == size_bytes and sha_rec.get("sha256"))
    info["sha256_verified"] = sha_ok
    info["sha256"] = sha_rec.get("sha256") if sha_ok else None
    info["inference_verified"] = path.name in STATE.verified_models
    info["error_message"] = STATE.model_errors.get(path.name)

    transient = STATE.model_states.get(path.name)
    if not info["standalone_llm"]:
        info["lifecycle_state"] = "unsupported"
    elif fit.get("compatibility_code") == "supported_insufficient_memory":
        info["lifecycle_state"] = "insufficient_memory"
    elif not fit["compatible"] and fit.get("compatibility_code") != "model_load_failed":
        info["lifecycle_state"] = "unsupported"
    elif transient == "loading":
        info["lifecycle_state"] = "loading"
    elif STATE.active_model == path.name and STATE.llama_running and STATE.active_requests > 0:
        info["lifecycle_state"] = "generating"
    elif STATE.active_model == path.name and STATE.llama_running:
        info["lifecycle_state"] = "loaded"
    elif transient == "failed":
        info["lifecycle_state"] = "failed"
    elif transient == "unloaded":
        info["lifecycle_state"] = "unloaded"
    elif sha_ok:
        info["lifecycle_state"] = "ready_to_load"
    else:
        info["lifecycle_state"] = "downloaded"
    return info


def scan_models(models_dir: Path, hw: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    models_dir.mkdir(parents=True, exist_ok=True)
    return [inspect_gguf(p, hw=hw) for p in sorted(models_dir.glob("*.gguf"))]


def find_llama_server(cfg: Dict[str, Any]) -> Optional[Path]:
    explicit = str(cfg.get("llama_server_path") or "").strip()
    if explicit and Path(explicit).is_file():
        return Path(explicit)
    home = Path.home()
    # Standalone canonical locations ONLY — never silently substitute a separate Termux-linked build!
    candidates = (
        BASE_DIR / "bin" / "llama-server",
        home / "hambak-ai" / "bin" / "llama-server",
        BASE_DIR / "llama-server",
    )
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    w = shutil.which("llama-server")
    return Path(w) if w else None


def build_llama_env(exe: Path, cfg: Dict[str, Any]) -> Dict[str, str]:
    env = dict(os.environ)
    lib_dirs: List[str] = []
    # Canonical upstream b13870 layout places executable, core .so libs, and libggml-cpu-*.so together in bin/.
    # Put exe.parent first, then sibling/legacy lib/ dirs for backward compatibility with older installs.
    standalone_dirs = (
        exe.parent,
        exe.parent.parent / "lib",
        BASE_DIR / "lib",
        Path.home() / "hambak-ai" / "lib",
    )
    is_standalone_bundle = any((d / "libllama-server-impl.so").is_file() for d in standalone_dirs if d.is_dir())
    for cand in standalone_dirs:
        if cand.is_dir():
            lib_dirs.append(str(cand))
    for extra in (cfg.get("extra_lib_dirs") or []):
        ep = Path(str(extra))
        if ep.is_dir():
            lib_dirs.append(str(ep))
    # Do NOT mix Termux $PREFIX/lib into the standalone pure-Bionic dynamic runtime
    if not is_standalone_bundle:
        existing = env.get("LD_LIBRARY_PATH", "")
        if existing:
            lib_dirs.extend(p for p in existing.split(":") if p)
    dedup: List[str] = []
    for p in lib_dirs:
        if p not in dedup:
            dedup.append(p)
    if dedup:
        env["LD_LIBRARY_PATH"] = ":".join(dedup)
    # CRITICAL (llama.cpp b13870): GGML_BACKEND_PATH is passed straight to dlopen() for a SINGLE .so file,
    # NOT a directory. Setting it to a directory breaks backend discovery.
    explicit_backend = str(cfg.get("ggml_backend_path") or env.get("GGML_BACKEND_PATH") or "").strip()
    if explicit_backend and Path(explicit_backend).is_file():
        env["GGML_BACKEND_PATH"] = str(Path(explicit_backend))
    else:
        env.pop("GGML_BACKEND_PATH", None)
    return env


def inspect_elf_arch(path: Path) -> Optional[str]:
    try:
        with open(path, "rb") as fh:
            hdr = fh.read(20)
        if len(hdr) < 20 or hdr[:4] != b"\x7fELF":
            return None
        endian = "<" if hdr[5] == 1 else ">"
        e_machine = struct.unpack(endian + "H", hdr[18:20])[0]
        return ELF_MACHINES.get(e_machine, f"elf_{e_machine}")
    except Exception:
        return None


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _is_android_system_lib(name: str) -> bool:
    low = name.lower()
    if low in ANDROID_SYSTEM_LIBS:
        return True
    return any(low.startswith(s.replace(".so", ".so.")) for s in ANDROID_SYSTEM_LIBS)


def load_runtime_checksums() -> Optional[Dict[str, Any]]:
    for cand in (RUNTIME_CHECKSUMS_PATH, BASE_DIR / "bin" / "runtime_checksums.json"):
        if cand.is_file():
            try:
                data = json.loads(cand.read_text(encoding="utf-8"))
                if isinstance(data, dict) and isinstance(data.get("files"), list):
                    return data
            except Exception:
                pass
    return None


def verify_llama_binary(exe: Optional[Path], cfg: Dict[str, Any], skip_exec: bool = False) -> Dict[str, Any]:
    if not exe or not exe.is_file():
        return {
            "found": False,
            "executable": False,
            "binary_kind": "missing",
            "version_ok": False,
            "startup_ok": False,
            "overall_ok": False,
            "error": "llama-server not found",
        }
    exe_size = exe.stat().st_size
    info: Dict[str, Any] = {
        "found": True,
        "path": str(exe),
        "size_bytes": exe_size,
        "size_mb": round(exe_size / (1024**2), 2),
        "sha256": None,
        "executable": os.access(exe, os.X_OK),
        "elf_arch": inspect_elf_arch(exe),
        "binary_kind": "unknown",
        "needed_libs": [],
        "search_dirs": [],
        "core_libs_found": [],
        "cpu_backends_found": [],
        "cpu_backends_installed": [],
        "cpu_backends_dir": None,
        "backends_colocated_with_exe": False,
        "backend_load_ok": None,
        "loaded_backend_name": None,
        "loaded_backend_path": None,
        "backend_error": None,
        "backend_warning": None,
        "gguf_inference_verified": bool(STATE.verified_models),
        "missing_libs": [],
        "termux_only_deps": [],
        "total_engine_bytes": exe_size,
        "total_engine_mb": round(exe_size / (1024**2), 2),
        "checksum_manifest_present": False,
        "checksum_verified": None,
        "checksum_mismatches": [],
        "version_output": None,
        "version_ok": False,
        "startup_ok": False,
        "overall_ok": False,
        "error": None,
    }
    if not info["executable"] and os.name == "posix":
        try:
            os.chmod(exe, 0o755)
            info["executable"] = os.access(exe, os.X_OK)
        except Exception:
            pass
    try:
        info["sha256"] = _sha256_file(exe)
    except Exception:
        pass

    # Candidate local library directories (canonical exe.parent/bin/ first, then legacy lib/ fallback)
    search_dirs: List[Path] = []
    for cand in (
        exe.parent,
        exe.parent.parent / "lib",
        BASE_DIR / "lib",
    ):
        if cand.is_dir() and cand not in search_dirs:
            search_dirs.append(cand)
    for extra in (cfg.get("extra_lib_dirs") or []):
        ep = Path(str(extra))
        if ep.is_dir() and ep not in search_dirs:
            search_dirs.append(ep)
    info["search_dirs"] = [str(d) for d in search_dirs]

    def find_lib(lib_name: str) -> Optional[Path]:
        for d in search_dirs:
            p = d / lib_name
            if p.is_file():
                return p
        return None

    # Inventory core engine libraries and CPU ISA backend plugins
    total_bytes = exe_size
    counted_paths = {exe.resolve()}
    core_found: List[str] = []
    for lib_name in DYNAMIC_CORE_LIBS:
        found = find_lib(lib_name)
        if found:
            core_found.append(lib_name)
            rp = found.resolve()
            if rp not in counted_paths:
                counted_paths.add(rp)
                total_bytes += found.stat().st_size
    info["core_libs_found"] = core_found

    cpu_backends: List[str] = []
    seen_backends = set()
    backend_dirs_found: List[Path] = []
    for d in search_dirs:
        dir_hits = sorted(d.glob("libggml-cpu-*.so"))
        if dir_hits and d not in backend_dirs_found:
            backend_dirs_found.append(d)
        for p in dir_hits:
            if p.name not in seen_backends:
                seen_backends.add(p.name)
                cpu_backends.append(p.name)
                rp = p.resolve()
                if rp not in counted_paths:
                    counted_paths.add(rp)
                    total_bytes += p.stat().st_size
    info["cpu_backends_found"] = cpu_backends
    info["cpu_backends_installed"] = cpu_backends
    if backend_dirs_found:
        info["cpu_backends_dir"] = backend_dirs_found[0].name
    info["total_engine_bytes"] = total_bytes
    info["total_engine_mb"] = round(total_bytes / (1024**2), 2)

    # Check co-location with exe.parent (required for ggml_backend_load_all()) or explicit file GGML_BACKEND_PATH
    exe_dir_has_cpu = any(exe.parent.glob("libggml-cpu-*.so"))
    cfg_backend = str(cfg.get("ggml_backend_path") or "").strip()
    env_backend = str(os.environ.get("GGML_BACKEND_PATH") or "").strip()
    explicit_backend_file_ok = bool(cfg_backend and Path(cfg_backend).is_file())
    if env_backend and Path(env_backend).is_dir():
        info["backend_warning"] = (
            f"Inherited GGML_BACKEND_PATH points to directory '{env_backend}'; "
            "it will be unset automatically because llama.cpp b13870 expects a single .so file."
        )
    info["backends_colocated_with_exe"] = exe_dir_has_cpu or explicit_backend_file_ok

    # Classify binary honestly (never mistake an orphaned 7 KB stub for a full engine!)
    if exe_size >= 5 * 1024 * 1024:
        info["binary_kind"] = "monolithic_binary"
    elif "libllama-server-impl.so" in core_found and total_bytes >= 50 * 1024 * 1024:
        info["binary_kind"] = "dynamic_launcher"
    else:
        info["binary_kind"] = "incomplete_stub"

    # Parse ELF DT_NEEDED dependencies and confirm every non-system library resolves locally
    needed_all: List[str] = []
    if shutil.which("readelf"):
        raw = _run_cmd(["readelf", "-d", str(exe)], timeout=4.0)
        needed_all = re.findall(r"NEEDED[^\[]+\[([^\]]+\.so[^\]]*)\]", raw)[:40]
        info["needed_libs"] = needed_all
    missing: List[str] = []
    termux_deps: List[str] = []
    for lib_name in needed_all:
        if _is_android_system_lib(lib_name):
            continue
        if find_lib(lib_name) is None:
            missing.append(lib_name)
            if any(lib_name.startswith(pref) for pref in TERMUX_ONLY_LIB_PREFIXES):
                termux_deps.append(lib_name)
    if info["binary_kind"] == "incomplete_stub" and "libllama-server-impl.so" not in missing:
        missing.append("libllama-server-impl.so")
    info["missing_libs"] = sorted(set(missing))
    info["termux_only_deps"] = sorted(set(termux_deps))

    # Verify byte sizes & SHA-256 checksums against packaged runtime_checksums.json when present
    # (Skip strict manifest match if user explicitly pointed at a separate custom build path)
    is_bundled_install = exe.resolve().parent in ((BASE_DIR / "bin").resolve(), (Path.home() / "hambak-ai" / "bin").resolve())
    ck_manifest = load_runtime_checksums() if is_bundled_install else None
    if ck_manifest:
        info["checksum_manifest_present"] = True
        mismatches: List[str] = []
        for entry in ck_manifest.get("files") or []:
            if not isinstance(entry, dict):
                continue
            name = str(entry.get("name") or "")
            role = str(entry.get("role") or "")
            if not name or role == "license":
                continue
            expected_size = int(entry.get("size_bytes") or 0)
            expected_sha = str(entry.get("sha256") or "").lower()
            inst_dir = str(entry.get("install_dir") or "bin")
            target_path = BASE_DIR / inst_dir / name
            if not target_path.is_file():
                alt_path = BASE_DIR / ("lib" if inst_dir == "bin" else "bin") / name
                if alt_path.is_file():
                    mismatches.append(f"{inst_dir}/{name} (found in wrong folder {alt_path.parent.name}/)")
                else:
                    mismatches.append(f"{inst_dir}/{name} (missing)")
                continue
            actual_size = target_path.stat().st_size
            if expected_size > 0 and actual_size != expected_size:
                mismatches.append(f"{inst_dir}/{name} (size {actual_size} != {expected_size})")
                continue
            if expected_sha:
                actual_sha = _sha256_file(target_path).lower()
                if actual_sha != expected_sha:
                    mismatches.append(f"{inst_dir}/{name} (SHA-256 mismatch)")
        info["checksum_mismatches"] = mismatches
        info["checksum_verified"] = len(mismatches) == 0

    errors: List[str] = []
    if cfg_backend and not Path(cfg_backend).is_file():
        info["backend_load_ok"] = False
        info["backend_error"] = f"Configured ggml_backend_path is not a valid .so file: {cfg_backend}"
        errors.append(info["backend_error"])
    if info["binary_kind"] == "incomplete_stub":
        errors.append(
            f"Incomplete runtime: llama-server is only {exe_size} bytes without required engine libraries "
            f"({', '.join(info['missing_libs']) or 'libllama-server-impl.so'})."
        )
    if info["missing_libs"]:
        errors.append(f"Missing required shared libraries: {', '.join(info['missing_libs'])}")
    if info["termux_only_deps"]:
        errors.append(f"Unbundled Termux-only dependencies detected: {', '.join(info['termux_only_deps'])}")
    if info["checksum_verified"] is False:
        errors.append(f"Integrity check failed: {', '.join(info['checksum_mismatches'][:5])}")
    if info["binary_kind"] == "dynamic_launcher":
        if not info["cpu_backends_installed"]:
            info["backend_load_ok"] = False
            info["backend_error"] = "No ARM64 CPU backend libraries (libggml-cpu-*.so) found."
            errors.append(info["backend_error"])
        elif not info["backends_colocated_with_exe"]:
            info["backend_load_ok"] = False
            info["backend_error"] = (
                f"ARM64 CPU backends exist in {info.get('cpu_backends_dir') or 'another folder'}/ "
                f"instead of {exe.parent.name}/ next to llama-server. "
                "ggml_backend_load_all() only scans the executable directory; re-run install_android_termux.sh."
            )
            errors.append(info["backend_error"])

    if not skip_exec:
        env = build_llama_env(exe, cfg)
        try:
            proc = subprocess.run([str(exe), "--version"], env=env, capture_output=True, text=True, timeout=10)
            out = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
            info["version_output"] = out[:400]
            info["version_ok"] = proc.returncode == 0
            if proc.returncode != 0:
                errors.append(f"--version exited {proc.returncode}: {out[:200]}")
        except Exception as exc:
            errors.append(f"--version failed: {exc}")

        if info["version_ok"]:
            try:
                hproc = subprocess.run([str(exe), "--help"], env=env, capture_output=True, text=True, timeout=10)
                hout = ((hproc.stdout or "") + "\n" + (hproc.stderr or "")).strip()
                has_server_flags = ("--host" in hout and "--port" in hout and ("-m," in hout or "--model" in hout))
                info["startup_ok"] = (hproc.returncode == 0 and has_server_flags)
                if not info["startup_ok"]:
                    errors.append(f"Engine --help startup check failed (code {hproc.returncode}, server_flags={has_server_flags}).")
            except Exception as exc:
                errors.append(f"Engine --help startup check failed: {exc}")

        if info["version_ok"] and info["startup_ok"] and info["backend_load_ok"] is not False:
            try:
                dproc = subprocess.run([str(exe), "--list-devices"], env=env, capture_output=True, text=True, timeout=10)
                dout = ((dproc.stdout or "") + "\n" + (dproc.stderr or "")).strip()
                dlow = dout.lower()
                m_loaded = re.search(r"loaded\s+([A-Za-z0-9_+-]+)\s+backend\s+from\s+([^\r\n]+)", dout, re.IGNORECASE)
                if m_loaded:
                    info["loaded_backend_name"] = m_loaded.group(1).strip()
                    info["loaded_backend_path"] = m_loaded.group(2).strip()
                    info["backend_load_ok"] = True
                if (
                    "no backends are loaded" in dlow
                    or "no cpu backend found" in dlow
                    or "failed to find ggml_backend_init" in dlow
                    or "failed to initialize backend" in dlow
                    or "incompatible api version" in dlow
                ):
                    info["backend_load_ok"] = False
                    info["backend_error"] = f"Backend probe reported load error: {dout[:240]}"
                    errors.append(info["backend_error"])
                elif dproc.returncode != 0:
                    info["backend_load_ok"] = False
                    info["backend_error"] = f"--list-devices exited {dproc.returncode}: {dout[:200]}"
                    errors.append(info["backend_error"])
                elif not m_loaded:
                    # Check if --list-devices printed any concrete non-(none) device line
                    dev_section = re.search(r"available devices:\s*(.+)", dout, re.IGNORECASE | re.DOTALL)
                    if dev_section:
                        dev_txt = dev_section.group(1).strip()
                        if dev_txt and dev_txt.lower() != "(none)":
                            info["backend_load_ok"] = True
                            info["loaded_backend_name"] = dev_txt.splitlines()[0].strip()[:80]
                    # On CPU-only llama.cpp builds, --list-devices may print "(none)" even when CPU works;
                    # stay honest (None = pending real GGUF test-local verification) unless an explicit error appeared.
            except Exception as exc:
                info["backend_warning"] = f"--list-devices probe skipped: {exc}"

    if errors:
        info["error"] = " | ".join(errors)
    if skip_exec:
        info["overall_ok"] = (len(errors) == 0)
    else:
        info["overall_ok"] = (len(errors) == 0 and info["version_ok"] and info["startup_ok"])
    return info


def acquire_wake_lock(enabled: bool, quiet: bool = False) -> bool:
    if not enabled or not shutil.which("termux-wake-lock"):
        return False
    try:
        res = subprocess.run(["termux-wake-lock"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
        ok = (res.returncode == 0)
        if ok:
            was_active = STATE.wake_lock_active
            STATE.wake_lock_active = True
            STATE.last_wake_refresh_ts = time.time()
            if not quiet and not was_active:
                print("[POWER] Acquired termux-wake-lock.")
        return ok
    except Exception:
        if not quiet:
            STATE.wake_lock_active = False
        return False


def refresh_wake_lock_if_due(cfg: Dict[str, Any]) -> None:
    if not cfg.get("wake_lock", True):
        return
    base_interval = max(30, int(cfg.get("wake_lock_refresh_sec", 90)))
    # Refresh more proactively during active background inference so OEMs do not release wake-lock mid-response.
    interval = min(60, base_interval) if STATE.active_requests > 0 else base_interval
    if (time.time() - STATE.last_wake_refresh_ts) >= interval:
        acquire_wake_lock(True, quiet=True)


def release_wake_lock(force: bool = False) -> None:
    if (not force and not STATE.wake_lock_active) or not shutil.which("termux-wake-unlock"):
        return
    try:
        subprocess.run(["termux-wake-unlock"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
    except Exception:
        pass
    STATE.wake_lock_active = False
    STATE.last_wake_refresh_ts = 0.0


def update_foreground_notification(cfg: Dict[str, Any], title: str, content: str, force: bool = False) -> bool:
    """Display/update a persistent ongoing Termux notification when Termux:API is installed."""
    if not cfg.get("foreground_notification", True) or not shutil.which("termux-notification"):
        STATE.notification_active = False
        return False
    now_ts = time.time()
    # If Termux:API CLI is installed WITHOUT the companion APK, back off so we don't hang every 15s.
    if STATE.notif_next_retry_ts > 0.0 and now_ts < STATE.notif_next_retry_ts:
        return STATE.notification_active
    signature = f"{title}|{content}"
    if not force and signature == STATE.last_notification_text and (now_ts - STATE.last_notification_ts) < 120.0:
        return STATE.notification_active
    try:
        res = subprocess.run(
            [
                "termux-notification",
                "--id", NOTIFICATION_ID,
                "--ongoing",
                "--priority", "low",
                "--title", title[:64],
                "--content", content[:160],
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=3,
        )
        ok = (res.returncode == 0)
        if ok:
            STATE.notification_active = True
            STATE.last_notification_text = signature
            STATE.last_notification_ts = now_ts
            STATE.notif_fail_count = 0
            STATE.notif_next_retry_ts = 0.0
        else:
            STATE.notification_active = False
            STATE.notif_fail_count += 1
            if STATE.notif_fail_count >= 2:
                STATE.notif_next_retry_ts = now_ts + 300.0
        return ok
    except Exception:
        STATE.notification_active = False
        STATE.notif_fail_count += 1
        if STATE.notif_fail_count >= 2:
            STATE.notif_next_retry_ts = now_ts + 300.0
        return False


def clear_foreground_notification() -> None:
    if not shutil.which("termux-notification-remove"):
        STATE.notification_active = False
        return
    try:
        subprocess.run(
            ["termux-notification-remove", NOTIFICATION_ID],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=3,
        )
    except Exception:
        pass
    STATE.notification_active = False
    STATE.last_notification_text = ""


def _probe_llama_health(cfg: Dict[str, Any], timeout: float = 2.0) -> Tuple[bool, Optional[str]]:
    """Query local llama-server /health and /v1/models to verify liveness and active model name."""
    host = str(cfg.get("llama_host") or "127.0.0.1")
    port = int(cfg.get("llama_port") or 8089)
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/health", timeout=timeout) as resp:
            if resp.status != 200:
                return False, None
    except Exception:
        return False, None
    model_name: Optional[str] = None
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/v1/models", timeout=timeout) as resp:
            if resp.status == 200:
                data = json.loads(resp.read().decode("utf-8"))
                items = data.get("data") or []
                if items and isinstance(items[0], dict):
                    raw_id = str(items[0].get("id") or "").strip()
                    if raw_id:
                        model_name = os.path.basename(raw_id)
    except Exception:
        pass
    return True, model_name


def adopt_existing_llama_server(cfg: Dict[str, Any]) -> bool:
    """Adopt a healthy already-running llama-server (keeps GGUF warm across agent crash/restart)."""
    saved_pid = _read_pid_file(LLAMA_PID_PATH)
    if saved_pid and _pid_alive(saved_pid):
        cmd = _pid_cmdline(saved_pid)
        if "llama-server" in cmd:
            ok, detected_model = _probe_llama_health(cfg, timeout=2.0)
            if ok:
                model_path: Optional[str] = None
                m = re.search(r"-m\s+(\S+)", cmd)
                if m:
                    cand = Path(m.group(1))
                    if cand.is_file():
                        model_path = str(cand)
                        if not detected_model:
                            detected_model = cand.name
                STATE.llama_running = True
                STATE.llama_proc = None
                STATE.runtime_phase = "loaded"
                STATE.auto_restart_allowed = True
                STATE.active_model = detected_model or STATE.active_model or "local.gguf"
                if model_path:
                    STATE.active_model_path = model_path
                STATE.llama_health_failures = 0
                STATE.last_llama_health_ts = time.time()
                _record_lifecycle_event("llama_adopted", {"llama_pid": saved_pid, "model": STATE.active_model})
                print(f"[RECOVERY] Adopted healthy running llama-server (pid={saved_pid}, model={STATE.active_model}) — model stayed loaded.")
                return True
    return False


def _is_llama_pid_alive(cfg: Dict[str, Any]) -> bool:
    if STATE.llama_proc is not None and STATE.llama_proc.poll() is None:
        return True
    saved_pid = _read_pid_file(LLAMA_PID_PATH)
    if saved_pid and _pid_alive(saved_pid) and "llama-server" in _pid_cmdline(saved_pid):
        return True
    return False


def resolve_effective_tuning(cfg: Dict[str, Any], hw: Dict[str, Any], model_info: Optional[Dict[str, Any]] = None) -> Tuple[int, int, int]:
    plan = resolve_dynamic_execution_plan(cfg, hw, model_info=model_info)
    return int(plan["threads"]), int(plan["ctx"]), int(plan["max_tokens"])


def resolve_dynamic_execution_plan(cfg: Dict[str, Any], hw: Dict[str, Any], model_info: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Dynamically choose threads, context, batch sizes, and GPU offload from device & GGUF metadata."""
    cfg_threads = int(cfg.get("cpu_threads") or 0)
    threads = cfg_threads if cfg_threads > 0 else int(hw.get("recommended_threads") or 2)
    threads = max(1, min(16, threads))
    tc = hw.get("thermal_c")
    if isinstance(tc, (int, float)) and tc >= float(cfg.get("thermal_throttle_c", 42.0)):
        threads = max(1, min(threads, 2))

    cfg_ctx = int(cfg.get("context_size") or 0)
    ctx = cfg_ctx if cfg_ctx > 0 else int(hw.get("recommended_context") or 1024)
    if model_info and isinstance(model_info.get("context_length"), int) and model_info["context_length"] > 0:
        ctx = min(ctx, int(model_info["context_length"]))
    ctx = max(512, min(16384, ctx))

    cfg_max_tok = int(cfg.get("max_tokens_default") or 0)
    max_tok = cfg_max_tok if cfg_max_tok > 0 else int(hw.get("recommended_max_tokens") or 256)
    max_tok = max(64, min(2048, max_tok))

    ram_free = hw.get("ram_free_gb")
    size_mb = float((model_info or {}).get("size_mb") or 0.0)
    if isinstance(ram_free, (int, float)) and ram_free >= 5.0 and size_mb < 3500:
        batch_size, ubatch_size = 512, 256
    elif isinstance(ram_free, (int, float)) and ram_free >= 2.5:
        batch_size, ubatch_size = 256, 128
    else:
        batch_size, ubatch_size = 128, 64

    # Only enable GPU layer offload when a genuine GPU backend is explicitly configured/detected
    gpu_supported = bool(hw.get("gpu_backend_available")) and bool(cfg.get("enable_gpu_offload", False))
    ngl = int(cfg.get("gpu_layers") or 99) if gpu_supported else 0
    return {
        "threads": threads,
        "ctx": ctx,
        "max_tokens": max_tok,
        "batch_size": batch_size,
        "ubatch_size": ubatch_size,
        "ngl": max(0, ngl),
        "backend": "gpu" if ngl > 0 else "cpu",
    }


def check_runtime_safety_pause(cfg: Dict[str, Any], hw: Dict[str, Any]) -> Optional[str]:
    tc = hw.get("thermal_c")
    if isinstance(tc, (int, float)) and tc >= float(cfg.get("thermal_pause_c", 49.0)):
        return f"Thermal safety pause ({tc}°C >= {cfg.get('thermal_pause_c', 49.0)}°C)"
    bat = hw.get("battery_pct")
    chg = hw.get("charging")
    if isinstance(bat, int) and chg is False and bat <= int(cfg.get("min_battery_pct", 12)):
        return f"Low battery pause ({bat}% <= {cfg.get('min_battery_pct', 12)}%, unplugged)"
    free_gb = hw.get("disk_free_gb")
    if isinstance(free_gb, (int, float)) and free_gb < float(cfg.get("min_free_storage_gb", 1.5)):
        return f"Low storage pause ({free_gb} GB free)"
    return None


def _read_log_tail(log_path: Path, max_chars: int = 1200) -> str:
    try:
        if log_path.exists():
            data = log_path.read_text(encoding="utf-8", errors="ignore")
            return _redact_secrets(data[-max_chars:].strip())
    except Exception:
        pass
    return ""


def _is_port_in_use(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.6):
            return True
    except OSError:
        return False


def classify_llama_failure(returncode: Optional[int], log_tail: str) -> Tuple[str, bool]:
    """Return (human_readable_reason, is_recoverable).
    Permanent failures MUST disable automatic restart loops immediately.
    """
    low = (log_tail or "").lower()
    if (
        "no backends are loaded" in low
        or "no cpu backend found" in low
        or "failed to find ggml_backend_init" in low
        or "failed to initialize backend" in low
        or "incompatible api version" in low
    ):
        return (
            "No GGML compute backend loaded — verify libggml-cpu-*.so files are co-located in bin/ next to llama-server "
            "and GGML_BACKEND_PATH is not set to a directory. Re-run install_android_termux.sh to repair.",
            False,
        )
    if "cannot locate symbol" in low or ("library" in low and "not found" in low) or "dlopen failed" in low:
        return ("Missing or incompatible shared library (.so) — rerun install_android_termux.sh to repair bin/.", False)
    if returncode in (-4, 132) or "illegal instruction" in low:
        return ("Illegal CPU instruction (SIGILL) — runtime backend incompatible with this CPU.", False)
    if "address already in use" in low or "could not bind" in low or "failed to bind" in low:
        return ("Port already in use — stop any stale llama-server process and try again.", False)
    if "error: invalid argument" in low or "unknown option" in low or "invalid parameter" in low:
        return ("Unsupported CLI argument passed to llama-server.", False)
    if "failed to load model" in low or "not a gguf" in low or "invalid magic" in low or "corrupt" in low or "unknown tensor" in low:
        return ("Model failed to load (corrupt, truncated, or unsupported GGUF file). Re-download or verify SHA-256.", False)
    if returncode in (-9, 137) or "bad_alloc" in low or "out of memory" in low or "failed to allocate" in low or "mmap failed" in low:
        return ("Killed for insufficient physical RAM (OOM / Android Low Memory Killer). Close background apps or choose a smaller model.", False)
    if returncode in (-11, 139) or "segmentation fault" in low:
        return (f"llama-server crashed with SIGSEGV (exit {returncode}).", True)
    if returncode is not None and returncode != 0:
        return (f"llama-server exited unexpectedly with code {returncode}.", True)
    return ("llama-server stopped unexpectedly.", True)


def _record_runtime_failure(model_name: str, msg: str, exit_code: Optional[int], reason: str, tail: str, recoverable: bool) -> None:
    clean_msg = _redact_secrets(msg)
    clean_tail = _redact_secrets(tail)
    STATE.last_error = clean_msg
    STATE.last_exit_code = exit_code
    STATE.last_exit_reason = reason
    STATE.last_stderr_tail = clean_tail
    STATE.llama_running = False
    STATE.llama_proc = None
    STATE.runtime_phase = "error"
    STATE.auto_restart_allowed = bool(recoverable)
    if model_name:
        STATE.model_states[model_name] = "failed"
        STATE.model_errors[model_name] = clean_msg
    print(f"[ERROR] {reason} (exit_code={exit_code})")
    if clean_tail:
        print(f"[STDERR TAIL]\n{clean_tail[:900]}")


def start_llama_server(cfg: Dict[str, Any], model_path: Path, is_auto_restart: bool = False) -> bool:
    with LLAMA_LOCK:
        if not model_path.is_file():
            _record_runtime_failure(model_path.name, f"Model file not found: {model_path.name}", None, "Model file missing on device.", "", False)
            return False

        exe = find_llama_server(cfg)
        if not exe:
            _record_runtime_failure(
                model_path.name,
                "Standalone llama-server not found in bin/. Run install_android_termux.sh (do not substitute Termux-linked custom builds).",
                None, "Executable missing.", "", False,
            )
            return False

        # Fast pre-flight binary & library integrity check (prevents blind crash loops!)
        pre = verify_llama_binary(exe, cfg, skip_exec=True)
        if not pre.get("overall_ok"):
            _record_runtime_failure(
                model_path.name,
                f"Runtime integrity check failed: {pre.get('error')}",
                None, "Runtime binary/library check failed.", str(pre.get("error") or ""), False,
            )
            return False

        # Hardware-aware physical RAM check (strictly excludes extended RAM / swap!)
        hw = probe_hardware(Path(cfg["models_dir"]), cfg)
        STATE.hardware = hw
        m_info = inspect_gguf(model_path, hw=hw)
        if not m_info.get("is_gguf"):
            _record_runtime_failure(
                model_path.name,
                f"'{model_path.name}' is not a valid GGUF file (bad header magic).",
                None, "Invalid GGUF file.", "", False,
            )
            return False
        if m_info.get("is_mmproj"):
            _record_runtime_failure(
                model_path.name,
                f"'{model_path.name}' is a vision projector (mmproj), not a standalone text LLM.",
                None, "Not a standalone LLM.", "", False,
            )
            return False
        fit = m_info.get("fit") or {}
        if not fit.get("compatible", True):
            ram_total = hw.get("ram_total_gb")
            ram_free = hw.get("ram_free_gb")
            rec = hw.get("recommended_models") or "a smaller quantized GGUF (e.g. Qwen2.5-0.5B-Q4_K_M)"
            _record_runtime_failure(
                model_path.name,
                f"Model '{model_path.name}' ({m_info.get('size_mb')} MB, est. {fit.get('estimated_ram_mb')} MB RAM) exceeds safe physical RAM "
                f"({ram_free} GB free / {ram_total} GB total; extended RAM ignored). Recommended: {rec}.",
                None, "Insufficient physical RAM for selected model.", "", False,
            )
            return False

        stop_llama_server(user_requested=False)

        host = str(cfg.get("llama_host") or "127.0.0.1")
        port = int(cfg.get("llama_port") or 8089)
        if _is_port_in_use(host, port):
            _record_runtime_failure(
                model_path.name,
                f"Local inference port {host}:{port} is already in use by another process. Stop stale llama-server processes before starting.",
                None, "Port already in use.", "", False,
            )
            return False

        LOGS_DIR.mkdir(parents=True, exist_ok=True)
        log_path = LOGS_DIR / "llama-server.log"
        plan = resolve_dynamic_execution_plan(cfg, hw, model_info=m_info)
        threads, ctx = int(plan["threads"]), int(plan["ctx"])
        env = build_llama_env(exe, cfg)
        cmd = [
            str(exe),
            "-m", str(model_path),
            "--host", host,
            "--port", str(port),
            "-c", str(ctx),
            "-t", str(threads),
            "-b", str(plan["batch_size"]),
            "-ub", str(plan["ubatch_size"]),
            "-ngl", str(plan["ngl"]),
            "--parallel", "1",
        ]
        if not is_auto_restart:
            STATE.restart_count = 0
        STATE.user_stopped = False
        STATE.runtime_phase = "loading"
        STATE.model_states[model_path.name] = "loading"
        STATE.model_errors.pop(model_path.name, None)
        STATE.last_error = None
        STATE.last_exit_code = None
        STATE.last_exit_reason = None
        STATE.last_stderr_tail = None
        print(
            f"[LLAMA] Starting ({threads}t, ctx={ctx}, batch={plan['batch_size']}/{plan['ubatch_size']}, "
            f"backend={plan['backend']}, est={fit.get('estimated_ram_mb')} MB RAM): {exe.name} -m {model_path.name}"
        )
        try:
            start_offset = log_path.stat().st_size if log_path.exists() else 0
            log_fh = open(log_path, "ab")
            log_fh.write(
                f"\n=== [{time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}] "
                f"LD_LIBRARY_PATH={env.get('LD_LIBRARY_PATH', '')} "
                f"GGML_BACKEND_PATH={env.get('GGML_BACKEND_PATH', '')} "
                f"CMD={' '.join(cmd)} ===\n".encode("utf-8")
            )
            log_fh.flush()
            proc = subprocess.Popen(
                cmd,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=log_fh,
                stderr=subprocess.STDOUT,
                start_new_session=True,
                close_fds=True,
            )
            log_fh.close()
            STATE.llama_proc = proc
            _write_pid_file(LLAMA_PID_PATH, proc.pid)
            STATE.llama_exe = str(exe)
            STATE.active_model = model_path.name
            STATE.active_model_path = str(model_path)
            STATE.active_threads = threads
            STATE.active_context = ctx
            health_url = f"http://{host}:{port}/health"
            deadline = time.time() + 90
            while time.time() < deadline:
                rc = proc.poll()
                if rc is not None:
                    try:
                        with open(log_path, "rb") as rf:
                            rf.seek(start_offset)
                            run_log = _redact_secrets(rf.read().decode("utf-8", errors="ignore").strip()[-1200:])
                    except Exception:
                        run_log = _read_log_tail(log_path, 1200)
                    reason, recoverable = classify_llama_failure(rc, run_log)
                    _record_runtime_failure(
                        model_path.name,
                        f"{reason} (exit {rc})",
                        rc, reason, run_log, recoverable,
                    )
                    return False
                try:
                    with urllib.request.urlopen(health_url, timeout=2) as resp:
                        if resp.status == 200:
                            STATE.llama_running = True
                            STATE.runtime_phase = "loaded"
                            STATE.auto_restart_allowed = True
                            STATE.model_states[model_path.name] = "loaded"
                            STATE.model_errors.pop(model_path.name, None)
                            STATE.last_error = None
                            STATE.last_exit_code = None
                            STATE.last_exit_reason = None
                            STATE.last_stderr_tail = None
                            print(f"[LLAMA] Ready on {health_url} ({model_path.name})")
                            return True
                except Exception:
                    time.sleep(0.9)
            tail = _read_log_tail(log_path, 1200)
            stop_llama_server(user_requested=False)
            _record_runtime_failure(
                model_path.name,
                f"Timed out waiting 90s for llama-server /health. Last log: {tail[:300]}",
                None, "Startup health-check timeout.", tail, False,
            )
            return False
        except Exception as exc:
            _record_runtime_failure(
                model_path.name,
                f"Failed to spawn llama-server: {exc}",
                None, f"Process launch failed: {exc}", "", False,
            )
            return False


def stop_llama_server(user_requested: bool = False) -> None:
    prev_model = STATE.active_model
    proc = STATE.llama_proc
    if proc and proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=6)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
    else:
        saved_pid = _read_pid_file(LLAMA_PID_PATH)
        if saved_pid and _pid_alive(saved_pid) and "llama-server" in _pid_cmdline(saved_pid):
            _terminate_pid(saved_pid, timeout_sec=6.0)
    STATE.llama_proc = None
    STATE.llama_running = False
    _remove_pid_file(LLAMA_PID_PATH)
    if user_requested:
        STATE.user_stopped = True
        STATE.auto_restart_allowed = False
        STATE.runtime_phase = "stopped"
        if prev_model:
            STATE.model_states[prev_model] = "unloaded"
        STATE.active_model = None
        STATE.active_model_path = None
        print(f"[LLAMA] Stopped cleanly{f' (unloaded {prev_model})' if prev_model else ''}.")


def api_request(
    cfg: Dict[str, Any],
    method: str,
    path: str,
    payload: Optional[Dict[str, Any]] = None,
    timeout: int = 20,
    _retried_auth: bool = False,
    _retried_net: int = 0,
) -> Optional[Dict[str, Any]]:
    base = str(cfg["server_url"]).rstrip("/")
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    extra = {"Connection": "close"}
    if data is not None:
        extra["Content-Type"] = "application/json; charset=utf-8"
    is_heartbeat = path.startswith("/api/node/v1/heartbeat")
    is_claim = path.startswith("/api/node/v1/jobs/claim")
    is_node_api = path.startswith("/api/node/v1/")

    headers, token_err = _build_auth_headers(cfg, extra=extra)
    if token_err:
        STATE.connected = False
        if reload_node_token_if_changed(cfg, force=True):
            headers, token_err = _build_auth_headers(cfg, extra=extra)
    if token_err:
        msg = f"Invalid node_token in config.json: {token_err}"
        STATE.last_error = msg
        STATE.last_auth_error = msg
        STATE.last_auth_failure_at = _utc_iso()
        STATE.credential_auth_ok = False
        if is_claim or is_heartbeat:
            STATE.job_claim_auth_ok = False
        if not STATE.auth_error_logged:
            STATE.auth_error_logged = True
            _record_lifecycle_event("auth_failed", {"path": path, "reason": token_err})
            print(
                f"[AUTH] Invalid node_token in config.json ({token_err}). "
                "Local offline inference remains available. Generate a full key via Private AI Studio -> Devices -> New Key, "
                "then save it with: python3 ~/hambak-ai/hambak_android_node.py set-token"
            )
        return None
    try:
        req = urllib.request.Request(f"{base}{path}", data=data, method=method, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            parsed = json.loads(resp.read().decode("utf-8"))
            STATE.consecutive_net_errors = 0
            if is_heartbeat:
                STATE.credential_auth_ok = True
                STATE.consecutive_hb_failures = 0
                STATE.cloud_backoff_sec = 0.0
                if STATE.last_error and ("/api/node/v1/heartbeat" in STATE.last_error or _is_connection_error_text(STATE.last_error)):
                    if not (STATE.job_claim_auth_ok is False and _is_auth_failure_text(STATE.last_error)):
                        STATE.last_error = None
            elif is_claim:
                STATE.credential_auth_ok = True
                STATE.job_claim_auth_ok = True
                STATE.last_claim_ok_at = _utc_iso()
                STATE.last_auth_error = None
                STATE.last_auth_failure_at = None
                if STATE.last_error and (_is_auth_failure_text(STATE.last_error) or _is_connection_error_text(STATE.last_error) or "/api/node/v1/jobs/claim" in STATE.last_error):
                    STATE.last_error = None
            elif is_node_api:
                STATE.credential_auth_ok = True
            if STATE.auth_error_logged and (is_claim or STATE.job_claim_auth_ok is not False):
                STATE.auth_error_logged = False
                _record_lifecycle_event("auth_recovered", {"path": path})
                print("[AUTH] Studio authentication recovered.")
            return parsed
    except urllib.error.HTTPError as exc:
        STATE.last_http_status = int(exc.code)
        body = _redact_secrets(exc.read().decode("utf-8", errors="ignore")[:300])
        err_msg = f"HTTP {exc.code} on {path}: {body}"
        if exc.code == 401 and not _retried_auth:
            if reload_node_token_if_changed(cfg, force=True):
                print(f"[AUTH] Retrying {path} once with reloaded node token.")
                return api_request(cfg, method, path, payload, timeout=timeout, _retried_auth=True)
        STATE.last_error = err_msg
        if exc.code == 401:
            STATE.connected = False
            STATE.credential_auth_ok = False
            STATE.last_auth_error = err_msg
            STATE.last_auth_failure_at = _utc_iso()
            if is_node_api:
                STATE.job_claim_auth_ok = False
            if not STATE.auth_error_logged:
                STATE.auth_error_logged = True
                _record_lifecycle_event("auth_failed", {"path": path, "http": 401})
                print(
                    f"[AUTH] HTTP 401 on {path} — node token was rejected or rotated. "
                    "Local offline inference remains active. Save the new full key with: "
                    "python3 ~/hambak-ai/hambak_android_node.py set-token"
                )
        return None
    except Exception as exc:
        STATE.last_http_status = None
        is_transient = _is_transient_socket_error(exc)
        # Normal Android Doze/radio-handoff socket abort (e.g. Errno 103): retry once immediately on a fresh socket!
        if is_transient and _retried_net < 1 and not STOP_EVENT.is_set():
            time.sleep(0.6)
            return api_request(cfg, method, path, payload, timeout=timeout, _retried_auth=_retried_auth, _retried_net=_retried_net + 1)
        STATE.consecutive_net_errors += 1
        err_msg = _redact_secrets(f"Connection error on {path}: {exc}")
        # Suppress isolated transient socket glitches from Studio's red runtime-error banner;
        # escalate only when >=3 consecutive network failures persist (or non-transient errors occur).
        if (not is_transient) or STATE.consecutive_net_errors >= 3:
            STATE.last_error = err_msg
        else:
            _record_lifecycle_event("transient_net_abort", {"path": path, "count": STATE.consecutive_net_errors})
        # Only flip cloud connected=False immediately on heartbeat failures or when heartbeat itself is stale (>30s).
        if is_heartbeat or (time.time() - STATE.last_heartbeat_ts) >= 30.0:
            STATE.connected = False
        return None


def api_post(cfg: Dict[str, Any], path: str, payload: Dict[str, Any], timeout: int = 20) -> Optional[Dict[str, Any]]:
    return api_request(cfg, "POST", path, payload, timeout=timeout)


def _api_post_with_status(cfg: Dict[str, Any], path: str, payload: Dict[str, Any], timeout: int = 20) -> Tuple[Optional[Dict[str, Any]], Optional[int]]:
    STATE.last_http_status = None
    res = api_request(cfg, "POST", path, payload, timeout=timeout)
    return res, (200 if isinstance(res, dict) else STATE.last_http_status)


_JOB_PERSIST_LOCK = threading.Lock()


def _atomic_write_json_0600(path: Path, data: Any) -> None:
    try:
        LOGS_DIR.mkdir(parents=True, exist_ok=True)
        tmp = path.parent / f".{path.name}.tmp.{os.getpid()}.{threading.get_ident()}"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False)
            fh.flush()
            os.fsync(fh.fileno())
        try:
            os.chmod(tmp, 0o600)
        except Exception:
            pass
        os.replace(tmp, path)
    except Exception:
        pass


def _load_pending_completions() -> Dict[str, Dict[str, Any]]:
    try:
        if PENDING_COMPLETIONS_PATH.is_file():
            raw = json.loads(PENDING_COMPLETIONS_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return {str(k): v for k, v in raw.items() if isinstance(v, dict)}
    except Exception:
        pass
    return {}


def _save_pending_completion(job_id: str, complete_payload: Dict[str, Any]) -> None:
    with _JOB_PERSIST_LOCK:
        pending = _load_pending_completions()
        pending[str(job_id)] = {
            "job_id": str(job_id),
            "saved_at": _utc_iso(),
            "attempts": int((pending.get(str(job_id)) or {}).get("attempts") or 0),
            "payload": complete_payload,
        }
        # Bound disk queue to the 25 most recent items
        if len(pending) > 25:
            ordered = sorted(pending.items(), key=lambda kv: str(kv[1].get("saved_at") or ""))
            pending = dict(ordered[-25:])
        _atomic_write_json_0600(PENDING_COMPLETIONS_PATH, pending)
        STATE.pending_completions_count = len(pending)


def _remove_pending_completion(job_id: str) -> None:
    with _JOB_PERSIST_LOCK:
        pending = _load_pending_completions()
        if str(job_id) in pending:
            pending.pop(str(job_id), None)
            if pending:
                _atomic_write_json_0600(PENDING_COMPLETIONS_PATH, pending)
            else:
                try:
                    PENDING_COMPLETIONS_PATH.unlink(missing_ok=True)
                except Exception:
                    pass
        STATE.pending_completions_count = len(pending)


def _is_job_pending_completion(job_id: str) -> bool:
    with _JOB_PERSIST_LOCK:
        return str(job_id) in _load_pending_completions()


def _save_active_job(job_id: str, model_name: str, started_ts: float, comp_tokens: int, partial_text: str) -> None:
    _atomic_write_json_0600(ACTIVE_JOB_PATH, {
        "job_id": str(job_id),
        "model_name": model_name,
        "started_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(started_ts)),
        "updated_at": _utc_iso(),
        "completion_tokens": int(comp_tokens),
        "content_chars": len(partial_text),
    })


def _clear_active_job() -> None:
    try:
        ACTIVE_JOB_PATH.unlink(missing_ok=True)
    except Exception:
        pass


def flush_pending_completions(cfg: Dict[str, Any], max_items: int = 5) -> int:
    """Retry delivering persisted finished responses after background network outages (idempotent)."""
    with _JOB_PERSIST_LOCK:
        pending = _load_pending_completions()
        STATE.pending_completions_count = len(pending)
        if not pending:
            return 0
        items = sorted(pending.items(), key=lambda kv: str(kv[1].get("saved_at") or ""))[:max(1, max_items)]

    delivered = 0
    for job_id, entry in items:
        payload = entry.get("payload")
        if not isinstance(payload, dict):
            _remove_pending_completion(job_id)
            continue
        res, http_code = _api_post_with_status(cfg, f"/api/node/v1/jobs/{job_id}/complete", payload, timeout=18)
        if isinstance(res, dict) and res.get("ok"):
            _remove_pending_completion(job_id)
            delivered += 1
            _record_lifecycle_event("pending_completion_delivered", {"job_id": job_id, "duplicate": bool(res.get("duplicate"))})
            print(f"[RECOVERY] Delivered persisted response for job {job_id}.")
        elif http_code in (404, 409):
            # Server explicitly rejected (job deleted/reassigned/already closed) — stop retrying forever.
            _remove_pending_completion(job_id)
            _record_lifecycle_event("pending_completion_dropped", {"job_id": job_id, "http": http_code})
        else:
            # Transient outage or 401 — keep safely on disk and retry later!
            with _JOB_PERSIST_LOCK:
                cur = _load_pending_completions()
                if job_id in cur:
                    cur[job_id]["attempts"] = int(cur[job_id].get("attempts") or 0) + 1
                    cur[job_id]["last_attempt_at"] = _utc_iso()
                    _atomic_write_json_0600(PENDING_COMPLETIONS_PATH, cur)
            break
    return delivered


def sanitize_filename(raw: str) -> str:
    name = os.path.basename(raw.strip())
    name = re.sub(r"[^A-Za-z0-9._-]+", "_", name)
    if not name or name in (".", ".."):
        return "model.gguf"
    return name


def download_with_resume(
    url: str,
    dest: Path,
    headers: Dict[str, str],
    expected_bytes: int = 0,
    expected_sha256: str = "",
    timeout: int = 180,
    progress_cb: Optional[Any] = None,
) -> Tuple[bool, str]:
    """Download a file using HTTP Range resumption and strict SHA-256 verification."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.parent / f".{dest.name}.part"
    existing = tmp.stat().st_size if tmp.exists() else 0
    if expected_bytes > 0 and existing > expected_bytes:
        tmp.unlink(missing_ok=True)
        existing = 0

    req_headers = dict(headers)
    if existing > 0:
        req_headers["Range"] = f"bytes={existing}-"
        print(f"[DL] Resuming {dest.name} from {round(existing / (1024**2), 1)} MB...")

    req = urllib.request.Request(url, method="GET", headers=req_headers)
    started = time.time()
    last_print = 0.0
    last_cb = 0.0
    try:
        try:
            resp_ctx = urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as exc:
            if exc.code == 416 and existing > 0:
                tmp.unlink(missing_ok=True)
                return download_with_resume(url, dest, headers, expected_bytes, expected_sha256, timeout, progress_cb=progress_cb)
            return False, f"HTTP {exc.code}: {exc.reason}"

        with resp_ctx as resp:
            status = getattr(resp, "status", 200)
            append_mode = (status == 206 and existing > 0)
            mode = "ab" if append_mode else "wb"
            got = existing if append_mode else 0
            if status == 200 and existing > 0:
                print("[DL] Server did not honor Range; restarting cleanly from 0.")
            with open(tmp, mode) as out:
                while True:
                    chunk = resp.read(256 * 1024)
                    if not chunk:
                        break
                    out.write(chunk)
                    got += len(chunk)
                    now = time.time()
                    if now - last_print >= 1.0:
                        pct = f"{(got * 100.0 / expected_bytes):.1f}%" if expected_bytes > 0 else f"{round(got/(1024**2), 1)} MB"
                        speed = round(((got - (existing if append_mode else 0)) / (1024**2)) / max(0.2, now - started), 2)
                        print(f"\r[DL] {pct} ({speed} MB/s)   ", end="", flush=True)
                        last_print = now
                    if progress_cb and (now - last_cb >= 15.0):
                        last_cb = now
                        try:
                            progress_cb(got, expected_bytes)
                        except Exception:
                            pass
            print()
    except Exception as exc:
        # Keep .part so user can resume after transient mobile network drops
        return False, f"Download interrupted (partial file kept for resume): {exc}"

    if expected_bytes > 0 and tmp.stat().st_size != expected_bytes:
        return False, f"Size mismatch: got {tmp.stat().st_size} bytes, expected {expected_bytes}. Partial file kept for resume."

    if expected_sha256:
        hasher = hashlib.sha256()
        with open(tmp, "rb") as fh:
            while True:
                blk = fh.read(1024 * 1024)
                if not blk:
                    break
                hasher.update(blk)
        actual = hasher.hexdigest().lower()
        if actual != expected_sha256.strip().lower():
            tmp.unlink(missing_ok=True)
            return False, f"SHA-256 mismatch! Expected {expected_sha256[:16]}…, got {actual[:16]}…. Corrupt file deleted."

    tmp.replace(dest)
    return True, f"Saved {dest} ({round(dest.stat().st_size / (1024**2), 1)} MB)"


def _alnum(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", s.lower())


def resolve_local_model_for_job(job: Dict[str, Any], models: List[Dict[str, Any]]) -> Optional[Path]:
    """Match a Studio job's requested model_id/model_name strictly to a standalone local GGUF."""
    needles = [
        _alnum(str(job.get("model_id") or "")),
        _alnum(str(job.get("model_name") or "")),
    ]
    needles = [n for n in needles if len(n) >= 4 and n not in ("privatelocalgguf", "localdefault", "default")]
    if not needles:
        return Path(STATE.active_model_path) if STATE.active_model_path else None
    for m in models:
        if not m.get("standalone_llm"):
            continue
        stem = _alnum(Path(str(m.get("filename") or "")).stem)
        if any(n == stem or n in stem or stem in n for n in needles):
            return Path(str(m["path"]))
    return None


def load_runtime_manifest(cfg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    url_path = str(cfg.get("runtime_manifest_url") or "/api/node/v1/runtime/manifest")
    if cfg.get("node_token"):
        remote = api_request(cfg, "GET", url_path, timeout=15)
        if isinstance(remote, dict) and isinstance(remote.get("artifacts"), list):
            return remote
    if LOCAL_MANIFEST_PATH.exists():
        try:
            data = json.loads(LOCAL_MANIFEST_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return None


def select_best_runtime_artifact(hw: Dict[str, Any], manifest: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Select the highest-priority compatible ready artifact (never returns incompatible ISA)."""
    artifacts = manifest.get("artifacts") or []
    cpu_arch = str(hw.get("cpu_arch") or "").lower()
    feats = set(f.upper() for f in (hw.get("cpu_features") or []))
    sdk = hw.get("sdk_int")
    eligible = []
    for art in artifacts:
        if not isinstance(art, dict):
            continue
        if art.get("platform") != "android" or str(art.get("cpu_arch") or "").lower() != cpu_arch:
            continue
        if art.get("status") not in ("ready", "available") or not art.get("sha256"):
            continue
        if isinstance(sdk, int) and isinstance(art.get("min_sdk"), int) and sdk < art["min_sdk"]:
            continue
        req = set(str(f).upper() for f in (art.get("required_features") or []))
        if not req.issubset(feats):
            continue
        eligible.append(art)
    eligible.sort(key=lambda a: int(a.get("priority") or 0), reverse=True)
    return eligible[0] if eligible else None


def cmd_install_runtime(cfg: Dict[str, Any], force: bool = False) -> None:
    hw = probe_hardware(Path(cfg["models_dir"]), cfg)
    compat = hw.get("compatibility") or {}
    if not compat.get("can_install", True):
        print("[UNSUPPORTED] Device failed compatibility check.")
        for b in compat.get("blockers") or []:
            print(f"  - {b}")
        sys.exit(2)

    existing = find_llama_server(cfg)
    if existing and not force:
        ver = verify_llama_binary(existing, cfg)
        if ver.get("version_ok"):
            print(f"[OK] Verified existing llama-server at {existing} ({ver.get('size_mb')} MB).")
            print("     Pass --force to replace it with a newer manifest artifact.")
            return

    manifest = load_runtime_manifest(cfg)
    if not manifest:
        print("[ERROR] Could not load runtime manifest from server or local kit.")
        sys.exit(1)

    art = select_best_runtime_artifact(hw, manifest)
    if not art:
        bp = hw.get("build_profile") or {}
        print("[INFO] No prebuilt 'ready' binary matches this device in the manifest yet.")
        print(f"       Recommended profile: {bp.get('profile_id')} ({bp.get('label')})")
        print("       If you already compiled llama-server on-device, place it at ~/hambak-ai/bin/llama-server")
        print("       or keep it at $HOME/hambak-build/build-android/bin/llama-server (auto-detected).")
        sys.exit(3)

    base_url = str(cfg["server_url"]).rstrip("/")
    dl_url = str(art.get("download_url") or "")
    if dl_url and not dl_url.startswith("http"):
        dl_url = base_url + ("/" if not dl_url.startswith("/") else "") + dl_url
    dest_arc = BASE_DIR / str(art.get("filename") or "runtime.tar.gz")
    headers, _ = _build_auth_headers(cfg)
    ok, msg = download_with_resume(
        dl_url, dest_arc, headers,
        expected_bytes=int(art.get("size_bytes") or 0),
        expected_sha256=str(art.get("sha256") or ""),
    )
    if not ok and art.get("upstream_fallback_url"):
        fb_url = str(art["upstream_fallback_url"])
        fb_sha = str(art.get("upstream_fallback_sha256") or "")
        print(f"[FALLBACK] Primary download unavailable ({msg}); fetching verified official release...")
        ok, msg = download_with_resume(
            fb_url, dest_arc, {"User-Agent": VERSION},
            expected_bytes=0,
            expected_sha256=fb_sha,
        )
    if not ok:
        print(f"[ERROR] Runtime download failed: {msg}")
        sys.exit(1)

    # Backup current bin/ & lib/ for safe rollback on failed upgrade
    bin_dir = BASE_DIR / "bin"
    lib_dir = BASE_DIR / "lib"
    for src_d, bak_d in ((bin_dir, BACKUP_BIN_DIR), (lib_dir, BACKUP_LIB_DIR)):
        if bak_d.exists():
            shutil.rmtree(bak_d, ignore_errors=True)
        if src_d.exists():
            shutil.copytree(src_d, bak_d)
    bin_dir.mkdir(parents=True, exist_ok=True)
    lib_dir.mkdir(parents=True, exist_ok=True)

    # Safe tar extraction: canonical upstream layout keeps executable, core .so libs & CPU backends together in bin/
    # so ggml_backend_load_all() discovers libggml-cpu-*.so automatically via /proc/self/exe directory.
    extracted_so = 0
    extracted_exe = False
    with tarfile.open(dest_arc, "r:gz") as tf:
        for member in tf.getmembers():
            if not member.isfile():
                continue
            parts = Path(member.name).parts
            if ".." in parts:
                print(f"[ERROR] Refused unsafe archive path: {member.name}")
                sys.exit(1)
            leaf = parts[-1]
            if leaf in ("llama-server", "LICENSE"):
                target_root = bin_dir
                mode = 0o644 if leaf == "LICENSE" else 0o755
            elif leaf in DYNAMIC_CORE_LIBS or (leaf.startswith("libggml-cpu-android_") and leaf.endswith(".so")):
                target_root = bin_dir
                mode = 0o755
            else:
                continue
            out_path = (target_root / leaf).resolve()
            if not str(out_path).startswith(str(target_root.resolve()) + os.sep):
                print(f"[ERROR] Refused unsafe target path: {leaf}")
                sys.exit(1)
            src_fh = tf.extractfile(member)
            if src_fh is None:
                continue
            with src_fh, open(out_path, "wb") as dst_fh:
                shutil.copyfileobj(src_fh, dst_fh)
            out_path.chmod(mode)
            if leaf == "llama-server":
                extracted_exe = True
            elif leaf.endswith(".so"):
                extracted_so += 1
    dest_arc.unlink(missing_ok=True)

    # Remove stale split .so copies left inside lib/ from earlier v1.2.2 installs so plugins load from bin/ only
    for stale_so in lib_dir.glob("*.so"):
        stale_so.unlink(missing_ok=True)

    def _rollback_dirs() -> None:
        for dst_d, bak_d in ((bin_dir, BACKUP_BIN_DIR), (lib_dir, BACKUP_LIB_DIR)):
            if bak_d.exists():
                shutil.rmtree(dst_d, ignore_errors=True)
                bak_d.rename(dst_d)
        print("[ROLLBACK] Restored previous bin/ and lib/ runtime.")

    if not extracted_exe or extracted_so == 0:
        print(f"[ERROR] Incomplete runtime archive (exe={extracted_exe}, shared_libs={extracted_so}).")
        _rollback_dirs()
        sys.exit(1)

    exe = bin_dir / "llama-server"
    ver = verify_llama_binary(exe, cfg)
    if not ver.get("overall_ok"):
        print(f"[ERROR] Installed runtime failed strict verification: {ver.get('error')}")
        _rollback_dirs()
        sys.exit(1)
    print(
        f"[OK] Installed {art['id']} (exe={ver.get('size_bytes')} B [{ver.get('binary_kind')}], "
        f"engine_total={ver.get('total_engine_mb')} MB, core_libs={len(ver.get('core_libs_found') or [])}, "
        f"cpu_backends={len(ver.get('cpu_backends_found') or [])}) and passed strict verification."
    )


def _scan_models_cached(models_dir: Path, hw: Dict[str, Any], force: bool = False) -> List[Dict[str, Any]]:
    now_ts = time.time()
    dir_mtime = 0.0
    try:
        if models_dir.exists():
            dir_mtime = float(models_dir.stat().st_mtime)
    except Exception:
        pass
    if (
        not force
        and STATE.models_found
        and (now_ts - STATE.models_cache_ts) < 25.0
        and dir_mtime == STATE.models_dir_mtime
    ):
        return STATE.models_found
    models = scan_models(models_dir, hw=hw)
    STATE.models_found = models
    STATE.models_cache_ts = now_ts
    STATE.models_dir_mtime = dir_mtime
    return models


def send_heartbeat_now(cfg: Dict[str, Any], force_scan: bool = False) -> bool:
    """Push an immediate, fast status/model-lifecycle update to Private AI Studio."""
    reload_node_token_if_changed(cfg)
    if not str(cfg.get("node_token") or "").strip():
        STATE.connected = False
        return False
    models_dir = Path(cfg["models_dir"])
    STATE.hardware = probe_hardware(models_dir, cfg, fast_cache=not force_scan)
    STATE.paused_reason = check_runtime_safety_pause(cfg, STATE.hardware)
    try:
        STATE.models_found = _scan_models_cached(models_dir, STATE.hardware, force=force_scan)
    except Exception:
        pass
    loaded = [{"id": STATE.active_model}] if (STATE.llama_running and STATE.active_model) else []
    local_models = [
        {
            "filename": m.get("filename"),
            "size_mb": m.get("size_mb"),
            "architecture": m.get("architecture"),
            "quantization": m.get("quantization"),
            "context_length": m.get("context_length"),
            "is_mmproj": bool(m.get("is_mmproj")),
            "standalone_llm": bool(m.get("standalone_llm")),
            "lifecycle_state": m.get("lifecycle_state"),
            "sha256_verified": bool(m.get("sha256_verified")),
            "sha256": m.get("sha256"),
            "inference_verified": bool(m.get("inference_verified")),
            "error_message": _redact_secrets(str(m.get("error_message") or "")) or None,
            "fit": m.get("fit"),
        }
        for m in STATE.models_found[:50]
    ]
    now_ts = time.time()
    if STATE.backend_diag_cache is None or (now_ts - STATE.backend_diag_ts) >= 300.0:
        try:
            exe = find_llama_server(cfg)
            if exe:
                STATE.backend_diag_cache = verify_llama_binary(exe, cfg, skip_exec=True)
                STATE.backend_diag_ts = now_ts
        except Exception:
            pass
    bdiag = STATE.backend_diag_cache or {}
    hw_payload = dict(STATE.hardware)
    hw_payload["llama_running"] = STATE.llama_running
    hw_payload["local_inference_ready"] = bool(STATE.llama_running and STATE.active_model and STATE.paused_reason is None)
    hw_payload["active_model"] = STATE.active_model if STATE.llama_running else None
    hw_payload["runtime_phase"] = STATE.runtime_phase
    hw_payload["restart_count"] = STATE.restart_count
    hw_payload["auto_restart_allowed"] = STATE.auto_restart_allowed
    hw_payload["supervisor_active"] = STATE.supervisor_active
    hw_payload["wake_lock_active"] = STATE.wake_lock_active
    hw_payload["foreground_notification_active"] = STATE.notification_active
    hw_payload["boot_recovery_enabled"] = BOOT_SCRIPT_PATH.is_file()
    reported_err = _redact_secrets(str(STATE.last_error or "")) or None
    if reported_err and _is_connection_error_text(reported_err) and STATE.consecutive_net_errors < 3:
        reported_err = None
    hw_payload["last_error"] = reported_err
    hw_payload["last_exit_code"] = STATE.last_exit_code
    hw_payload["last_exit_reason"] = _redact_secrets(str(STATE.last_exit_reason or "")) or None
    hw_payload["last_stderr_tail"] = _redact_secrets(str(STATE.last_stderr_tail or ""))[:800] or None
    hw_payload["credential_auth_ok"] = STATE.credential_auth_ok
    hw_payload["job_claim_auth_ok"] = STATE.job_claim_auth_ok
    hw_payload["last_claim_ok_at"] = STATE.last_claim_ok_at
    hw_payload["last_auth_error"] = _redact_secrets(str(STATE.last_auth_error or "")) or None
    hw_payload["last_auth_failure_at"] = STATE.last_auth_failure_at

    accepts_tasks = (
        bool(cfg.get("accepts_tasks", True))
        and STATE.llama_running
        and bool(STATE.active_model)
        and STATE.paused_reason is None
        and STATE.job_claim_auth_ok is not False
    )
    payload: Dict[str, Any] = {
        "runtime_version": VERSION,
        "device_class": "android_local",
        "is_always_on": False,
        "accepts_tasks": accepts_tasks,
        "max_concurrent": 1,
        "os_platform": hw_payload.get("os_platform"),
        "storage_total_gb": hw_payload.get("storage_total_gb"),
        "cpu_load_pct": hw_payload.get("cpu_load_pct"),
        "cpu_backends_installed": list(bdiag.get("cpu_backends_installed") or []),
        "cpu_backends_dir": bdiag.get("cpu_backends_dir"),
        "backends_colocated_with_exe": bdiag.get("backends_colocated_with_exe"),
        "backend_load_ok": bdiag.get("backend_load_ok"),
        "loaded_backend_name": bdiag.get("loaded_backend_name"),
        "backend_error": _redact_secrets(str(bdiag.get("backend_error") or "")) or None,
        "backend_warning": _redact_secrets(str(bdiag.get("backend_warning") or "")) or None,
        "gguf_inference_verified": bool(STATE.verified_models),
        "credential_auth_ok": STATE.credential_auth_ok,
        "job_claim_auth_ok": STATE.job_claim_auth_ok,
        "last_claim_ok_at": STATE.last_claim_ok_at,
        "last_auth_error": _redact_secrets(str(STATE.last_auth_error or "")) or None,
        "last_auth_failure_at": STATE.last_auth_failure_at,
        "hardware": hw_payload,
        "loaded_models": loaded,
        "local_models": local_models,
        "active_requests": STATE.active_requests,
    }
    hb_timeout = max(5, min(20, int(cfg.get("heartbeat_timeout_sec", 10))))
    res = api_post(cfg, "/api/node/v1/heartbeat", payload, timeout=hb_timeout)
    if res and res.get("success"):
        was_connected = STATE.connected
        STATE.connected = True
        STATE.last_heartbeat = time.strftime("%Y-%m-%d %H:%M:%S")
        STATE.last_heartbeat_ok_at = _utc_iso()
        STATE.last_heartbeat_ts = time.time()
        STATE.consecutive_hb_failures = 0
        STATE.cloud_backoff_sec = 0.0
        if not was_connected or not STATE.hb_connected_logged:
            if STATE.hb_connected_logged and not was_connected:
                _record_lifecycle_event("cloud_recovered", {"model": STATE.active_model})
            STATE.hb_connected_logged = True
            print(
                f"[SYNC] Studio heartbeat OK ({STATE.last_heartbeat}) — "
                f"phase={STATE.runtime_phase}, active_model={STATE.active_model if STATE.llama_running else 'none'}, "
                f"accepts_tasks={accepts_tasks}, verified_models={len(STATE.verified_models)}"
            )
        return True
    STATE.consecutive_hb_failures = min(10, STATE.consecutive_hb_failures + 1)
    if STATE.connected:
        _record_lifecycle_event("cloud_offline", {"error": str(STATE.last_error or "unreachable")[:160]})
        print(
            f"[SYNC] Heartbeat lost ({_redact_secrets(str(STATE.last_error or 'unreachable'))}); "
            "keeping local model warm and retrying with backoff."
        )
    STATE.connected = False
    return False


def execute_node_command(cfg: Dict[str, Any], job: Dict[str, Any]) -> None:
    """Execute an authenticated control command issued from Private AI Studio."""
    job_id = str(job["id"])
    opts = job.get("options") or {}
    cmd_name = str(opts.get("command") or "").strip().lower()
    target_filename = sanitize_filename(str(opts.get("filename") or "")) if opts.get("filename") else ""
    model_id = str(opts.get("model_id") or "").strip()
    models_dir = Path(cfg["models_dir"])

    print(f"[CMD] Executing Studio command '{cmd_name}' (job={job_id})")
    try:
        if cmd_name == "load_model":
            if not target_filename:
                raise RuntimeError("Missing filename for load_model command.")
            target_path = models_dir / target_filename
            if not target_path.is_file():
                raise RuntimeError(f"Model '{target_filename}' is not downloaded on this Android device yet.")
            STATE.model_states[target_filename] = "loading"
            send_heartbeat_now(cfg)
            ok = start_llama_server(cfg, target_path, is_auto_restart=False)
            send_heartbeat_now(cfg)
            if not ok:
                api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {
                    "error": _redact_secrets(STATE.last_error or "Failed to load model."),
                }, timeout=15)
                return
            api_post(cfg, f"/api/node/v1/jobs/{job_id}/complete", {
                "content": f"Loaded '{target_filename}' on device (ctx {STATE.active_context}, {STATE.active_threads} threads).",
                "model_name": target_filename,
                "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0, "latency_ms": 0,
            }, timeout=15)
            return

        if cmd_name in ("unload_model", "stop_runtime"):
            prev = STATE.active_model or "runtime"
            stop_llama_server(user_requested=True)
            send_heartbeat_now(cfg)
            api_post(cfg, f"/api/node/v1/jobs/{job_id}/complete", {
                "content": f"Stopped local runtime and unloaded '{prev}'.",
                "model_name": prev,
                "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0, "latency_ms": 0,
            }, timeout=15)
            return

        if cmd_name == "verify_model":
            if not target_filename:
                raise RuntimeError("Missing filename for verify_model command.")
            target_path = models_dir / target_filename
            if not target_path.is_file():
                raise RuntimeError(f"Model '{target_filename}' not found on device.")
            digest = _sha256_file(target_path)
            sz = target_path.stat().st_size
            mark_model_sha256_verified(target_filename, digest, sz)
            send_heartbeat_now(cfg)
            api_post(cfg, f"/api/node/v1/jobs/{job_id}/complete", {
                "content": f"SHA-256 verified for '{target_filename}': {digest}",
                "model_name": target_filename,
                "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0, "latency_ms": 0,
            }, timeout=15)
            return

        if cmd_name == "delete_model":
            if not target_filename or not opts.get("confirm"):
                raise RuntimeError("Model deletion requires explicit filename and confirm=true.")
            target_path = (models_dir / target_filename).resolve()
            if not str(target_path).startswith(str(models_dir.resolve()) + os.sep):
                raise RuntimeError("Unsafe model path rejected.")
            if STATE.active_model == target_filename:
                stop_llama_server(user_requested=True)
            if target_path.exists():
                target_path.unlink()
            STATE.model_states.pop(target_filename, None)
            STATE.model_errors.pop(target_filename, None)
            STATE.sha256_models.pop(target_filename, None)
            send_heartbeat_now(cfg)
            api_post(cfg, f"/api/node/v1/jobs/{job_id}/complete", {
                "content": f"Deleted '{target_filename}' from device storage.",
                "model_name": target_filename,
                "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0, "latency_ms": 0,
            }, timeout=15)
            return

        if cmd_name == "download_model":
            if not model_id and not target_filename:
                raise RuntimeError("Missing model_id for download_model command.")
            models = api_request(cfg, "GET", "/api/node/v1/models", timeout=20)
            items = models.get("models") if isinstance(models, dict) else []
            chosen = next(
                (m for m in items if (model_id and str(m.get("id")) == model_id) or (target_filename and str(m.get("original_filename")) == target_filename)),
                None,
            )
            if not chosen or not chosen.get("download_ready"):
                raise RuntimeError("Requested model is not ready for download on HAMBAK server.")
            expected_bytes = int(chosen.get("actual_size_bytes") or chosen.get("size_bytes") or 0)
            expected_sha = str(chosen.get("checksum_sha256") or "")
            models_dir.mkdir(parents=True, exist_ok=True)
            free_bytes = shutil.disk_usage(str(models_dir)).free
            if expected_bytes > 0 and free_bytes < expected_bytes + (512 * 1024 * 1024):
                raise RuntimeError("Insufficient free device storage (need file size + 512 MB buffer).")
            fname = sanitize_filename(str(chosen.get("original_filename") or f"{chosen['id']}.gguf"))
            if not fname.lower().endswith(".gguf"):
                fname += ".gguf"
            dest = models_dir / fname
            dl_path = str(chosen.get("download_endpoint") or f"/api/node/v1/models/{urllib.parse.quote(str(chosen['id']))}/download")
            url = f"{str(cfg['server_url']).rstrip('/')}{dl_path}"
            def _dl_keepalive(got_bytes: int, total_bytes: int) -> None:
                send_heartbeat_now(cfg)
                if total_bytes > 0:
                    pct = round(got_bytes * 100.0 / total_bytes, 1)
                    api_post(cfg, f"/api/node/v1/jobs/{job_id}/chunk", {
                        "delta": f"Downloading '{fname}': {round(got_bytes / (1024**2), 1)} / {round(total_bytes / (1024**2), 1)} MB ({pct}%)\n",
                    }, timeout=10)

            dl_headers, dl_tok_err = _build_auth_headers(cfg)
            if dl_tok_err:
                raise RuntimeError(f"Invalid node_token in config.json: {dl_tok_err}")
            ok, msg = download_with_resume(
                url, dest,
                dl_headers,
                expected_bytes=expected_bytes,
                expected_sha256=expected_sha,
                progress_cb=_dl_keepalive,
            )
            if not ok:
                raise RuntimeError(msg)
            actual_sha = expected_sha or _sha256_file(dest)
            mark_model_sha256_verified(fname, actual_sha, dest.stat().st_size)
            send_heartbeat_now(cfg)
            api_post(cfg, f"/api/node/v1/jobs/{job_id}/complete", {
                "content": f"Downloaded and SHA-256 verified '{fname}' ({round(dest.stat().st_size / (1024**2), 1)} MB).",
                "model_name": fname,
                "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0, "latency_ms": 0,
            }, timeout=15)
            return

        raise RuntimeError(f"Unsupported node command '{cmd_name}'.")
    except Exception as exc:
        err = _redact_secrets(str(exc))
        STATE.last_error = err
        api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": err}, timeout=15)
        send_heartbeat_now(cfg)
        print(f"[CMD] {cmd_name} failed: {err}")


def execute_job(cfg: Dict[str, Any], job: Dict[str, Any]) -> None:
    opts = job.get("options") or {}
    if isinstance(opts, dict) and opts.get("kind") == "node_command":
        execute_node_command(cfg, job)
        return

    job_id = str(job["id"])
    if _is_job_pending_completion(job_id):
        print(f"[JOB] {job_id} already completed locally — flushing persisted response instead of re-running.")
        flush_pending_completions(cfg)
        return

    messages = job.get("messages") or []
    options = opts if isinstance(opts, dict) else {}
    models_dir = Path(cfg["models_dir"])
    hw = STATE.hardware or probe_hardware(models_dir, cfg)

    # Thermal/battery safety guard
    pause_reason = check_runtime_safety_pause(cfg, hw)
    if pause_reason:
        api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": pause_reason}, timeout=15)
        return

    # Strict per-job model verification (NEVER silently run the wrong model or cloud fallback!)
    STATE.models_found = _scan_models_cached(models_dir, hw=hw)
    target_path = resolve_local_model_for_job(job, STATE.models_found)
    requested_label = str(job.get("model_name") or job.get("model_id") or "")
    if requested_label and requested_label.lower() not in ("private local gguf", "local-default"):
        if target_path is None:
            err = f"Requested model '{requested_label}' is not installed locally on this device."
            api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": err}, timeout=15)
            return
        if not STATE.llama_running or STATE.active_model != target_path.name:
            if not cfg.get("auto_switch_model", True):
                err = f"Active model is '{STATE.active_model or 'none'}', but job requested '{target_path.name}'."
                api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": err}, timeout=15)
                return
            if not start_llama_server(cfg, target_path, is_auto_restart=False):
                api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": _redact_secrets(STATE.last_error or "Model load failed.")}, timeout=15)
                return
    elif not STATE.llama_running:
        api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {
            "error": _redact_secrets(STATE.last_error or "No model is loaded on this Android device yet. Load a compatible model from Private AI Studio."),
        }, timeout=15)
        return

    _, _, default_max_tok = resolve_effective_tuning(cfg, hw)
    max_tokens = int(options.get("max_tokens") or default_max_tok)
    temperature = float(options.get("temperature") or 0.35)
    url = f"http://{cfg['llama_host']}:{cfg['llama_port']}/v1/chat/completions"

    started = time.time()
    active_model_name = STATE.active_model or "android-local-gguf"
    with STATE.lock:
        STATE.active_requests += 1
        STATE.active_job_id = job_id
        STATE.active_job_tokens = 0
        STATE.active_job_started_ts = started
        STATE.runtime_phase = "generating"
        if STATE.active_model:
            STATE.model_states[STATE.active_model] = "generating"

    _save_active_job(job_id, active_model_name, started, 0, "")
    update_foreground_notification(cfg, "HAMBAK AI Node v1.2.2", f"Generating · {active_model_name}", force=True)

    # Decoupled snapshot state shared between the SSE reader (never blocked by network!)
    # and the background chunk publisher thread (uses idempotent full_content snapshots).
    snap_lock = threading.Lock()
    snap: Dict[str, Any] = {"collected": "", "tokens": 0, "done": False}
    cancel_ev = threading.Event()
    pub_wake = threading.Event()

    def _chunk_publisher() -> None:
        last_sent_len = 0
        last_keepalive_ts = 0.0
        while not STOP_EVENT.is_set() and not cancel_ev.is_set():
            pub_wake.wait(0.65)
            pub_wake.clear()
            with snap_lock:
                cur_text = str(snap["collected"])
                cur_tok = int(snap["tokens"])
                is_done = bool(snap["done"])
            now = time.time()
            should_send = (len(cur_text) > last_sent_len) or (
                not is_done and (now - last_keepalive_ts) >= 20.0
            )
            if should_send and cur_text:
                delta_part = cur_text[last_sent_len:] if len(cur_text) >= last_sent_len else ""
                elapsed = max(0.05, now - started)
                res = api_post(cfg, f"/api/node/v1/jobs/{job_id}/chunk", {
                    "delta": delta_part,
                    "full_content": cur_text,
                    "tokens_per_sec": round(cur_tok / elapsed, 2),
                    "completion_tokens": cur_tok,
                }, timeout=8)
                if isinstance(res, dict):
                    last_sent_len = len(cur_text)
                    last_keepalive_ts = now
                    if res.get("cancel_requested"):
                        cancel_ev.set()
                        break
            if is_done:
                break

    pub_thread = threading.Thread(target=_chunk_publisher, daemon=True)
    pub_thread.start()

    collected = ""
    comp_tokens = 0
    cancelled = False
    last_disk_save = started
    try:
        req = urllib.request.Request(
            url,
            data=json.dumps({
                "model": active_model_name,
                "messages": messages,
                "max_tokens": max(32, min(2048, max_tokens)),
                "temperature": max(0.0, min(1.5, temperature)),
                "stream": True,
            }).encode("utf-8"),
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=300) as resp:
            for raw_line in resp:
                if cancel_ev.is_set() or STOP_EVENT.is_set():
                    cancelled = cancel_ev.is_set()
                    break
                line = raw_line.decode("utf-8", errors="ignore").strip()
                if not line.startswith("data:"):
                    continue
                payload_str = line[5:].strip()
                if payload_str == "[DONE]":
                    break
                try:
                    chunk = json.loads(payload_str)
                except Exception:
                    continue
                delta = ((chunk.get("choices") or [{}])[0].get("delta") or {}).get("content") or ""
                if not delta:
                    continue
                collected += delta
                comp_tokens += 1
                with snap_lock:
                    snap["collected"] = collected
                    snap["tokens"] = comp_tokens
                with STATE.lock:
                    STATE.active_job_tokens = comp_tokens
                now = time.time()
                if (now - last_disk_save) >= 5.0:
                    _save_active_job(job_id, active_model_name, started, comp_tokens, collected)
                    last_disk_save = now
                if len(collected) >= 32 and comp_tokens % 2 == 0:
                    pub_wake.set()

        with snap_lock:
            snap["done"] = True
        pub_wake.set()
        pub_thread.join(timeout=4.0)

        latency_ms = int((time.time() - started) * 1000)
        tps = round(comp_tokens / max(0.05, latency_ms / 1000.0), 2)
        STATE.last_tok_per_sec = tps
        if not cancelled and comp_tokens > 0 and STATE.active_model:
            mark_model_inference_verified(STATE.active_model, tps, latency_ms)
        prompt_est = max(1, sum(len(str(m.get("content", ""))) for m in messages) // 4)
        complete_payload = {
            "content": collected,
            "model_name": active_model_name,
            "prompt_tokens": prompt_est,
            "completion_tokens": comp_tokens,
            "total_tokens": prompt_est + comp_tokens,
            "tokens_per_sec": tps,
            "latency_ms": latency_ms,
            "cancelled": cancelled,
        }
        # Persist BEFORE sending /complete so temporary background network loss NEVER loses a finished answer!
        _save_pending_completion(job_id, complete_payload)
        delivered = False
        for attempt, delay in enumerate((0.0, 2.0, 5.0)):
            if delay > 0:
                if _sleep_interruptible(delay):
                    break
            comp_res, http_code = _api_post_with_status(cfg, f"/api/node/v1/jobs/{job_id}/complete", complete_payload, timeout=18)
            if isinstance(comp_res, dict) and comp_res.get("ok"):
                _remove_pending_completion(job_id)
                delivered = True
                break
            if http_code in (404, 409):
                _remove_pending_completion(job_id)
                delivered = True
                break
        with STATE.lock:
            STATE.completed_requests += 1
        if delivered:
            print(f"[JOB] {job_id} {'cancelled' if cancelled else 'completed'} ({comp_tokens} tok, {tps} tok/s, {latency_ms} ms)")
        else:
            _record_lifecycle_event("completion_queued_offline", {"job_id": job_id, "tokens": comp_tokens})
            print(f"[JOB] {job_id} finished locally ({comp_tokens} tok) — saved to pending_completions.json for auto-delivery on reconnect.")
    except Exception as exc:
        with snap_lock:
            snap["done"] = True
        pub_wake.set()
        pub_thread.join(timeout=2.0)
        err_msg = _redact_secrets(str(exc))
        STATE.last_error = err_msg
        with STATE.lock:
            STATE.failed_requests += 1
        api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": err_msg}, timeout=15)
        print(f"[JOB] {job_id} failed: {err_msg}")
    finally:
        _clear_active_job()
        with STATE.lock:
            STATE.active_requests = max(0, STATE.active_requests - 1)
            STATE.active_job_id = None
            STATE.active_job_tokens = 0
            STATE.active_job_started_ts = 0.0
            if STATE.llama_running:
                STATE.runtime_phase = "loaded"
                if STATE.active_model:
                    STATE.model_states[STATE.active_model] = "loaded"
        title, content = _notification_summary()
        update_foreground_notification(cfg, title, content, force=True)


def _sleep_interruptible(seconds: float, wake_ev: Optional[threading.Event] = None) -> bool:
    """Wait up to seconds; return True if STOP_EVENT fired, False on timeout or wake_ev."""
    deadline = time.time() + max(0.1, seconds)
    while not STOP_EVENT.is_set():
        if wake_ev is not None and wake_ev.is_set():
            wake_ev.clear()
            return False
        rem = deadline - time.time()
        if rem <= 0:
            return False
        STOP_EVENT.wait(min(0.5, rem))
    return True


def _notification_summary() -> Tuple[str, str]:
    title = "HAMBAK AI Node v1.2.2"
    model = STATE.active_model if STATE.llama_running else None
    if STATE.active_requests > 0:
        tok = STATE.active_job_tokens
        return title, f"Generating ({tok} tok) · {model or 'local'}"
    if STATE.job_claim_auth_ok is False or STATE.credential_auth_ok is False:
        return title, f"Auth required · Local: {model or 'standby'}"
    if STATE.connected and model:
        return title, f"Online · {model}"
    if STATE.llama_running and model:
        return title, f"Offline local · {model} (retrying sync)"
    if STATE.connected:
        return title, "Online · Standby (no model loaded)"
    return title, "Running in background · retrying sync"


def keepalive_loop(cfg: Dict[str, Any]) -> None:
    """Network-independent thread keeping wake-lock & foreground notification alive during outages/generation."""
    while not STOP_EVENT.is_set():
        try:
            refresh_wake_lock_if_due(cfg)
            title, content = _notification_summary()
            update_foreground_notification(cfg, title, content, force=(STATE.active_requests > 0))
        except Exception:
            pass
        if _sleep_interruptible(15.0):
            break


def _check_llama_liveness(cfg: Dict[str, Any], max_restarts: int) -> None:
    """Detect exited OR hung llama-server (including adopted processes) and recover safely."""
    if STATE.user_stopped or not STATE.auto_restart_allowed or not STATE.active_model_path:
        return
    crashed = False
    rc: Optional[int] = None
    if STATE.llama_proc is not None and STATE.llama_proc.poll() is not None:
        crashed = True
        rc = STATE.llama_proc.poll()
    elif STATE.llama_running and (time.time() - STATE.last_llama_health_ts) >= 20.0:
        STATE.last_llama_health_ts = time.time()
        if not _is_llama_pid_alive(cfg):
            crashed = True
            rc = None
        else:
            healthy, _ = _probe_llama_health(cfg, timeout=2.0)
            if healthy:
                STATE.llama_health_failures = 0
            else:
                STATE.llama_health_failures += 1
                if STATE.llama_health_failures >= 3:
                    crashed = True
                    _record_lifecycle_event("llama_unhealthy", {"model": STATE.active_model, "failures": STATE.llama_health_failures})
                    stop_llama_server(user_requested=False)

    if not crashed:
        return

    tail = _read_log_tail(LOGS_DIR / "llama-server.log", 1000)
    reason, recoverable = classify_llama_failure(rc, tail)
    if not recoverable:
        _record_runtime_failure(Path(STATE.active_model_path).name, f"{reason} (exit {rc})", rc, reason, tail, False)
        _record_lifecycle_event("llama_fatal_exit", {"exit_code": rc, "reason": reason})
        send_heartbeat_now(cfg)
    elif STATE.restart_count < max_restarts and STATE.paused_reason is None:
        STATE.restart_count += 1
        backoff = min(30, 2 ** STATE.restart_count)
        print(f"[RECOVERY] llama-server exited/unhealthy (code {rc}: {reason}); restart {STATE.restart_count}/{max_restarts} in {backoff}s...")
        _record_lifecycle_event("llama_restart", {"attempt": STATE.restart_count, "exit_code": rc})
        STATE.llama_running = False
        STATE.llama_health_failures = 0
        STATE.runtime_phase = "loading"
        send_heartbeat_now(cfg)
        if _sleep_interruptible(backoff, WORKER_WAKE_EVENT):
            return
        if not STATE.user_stopped and start_llama_server(cfg, Path(STATE.active_model_path), is_auto_restart=True):
            STATE.restart_count = 0
        send_heartbeat_now(cfg)
    else:
        _record_runtime_failure(
            Path(STATE.active_model_path).name,
            f"Stopped restarting after {STATE.restart_count} failed attempts. Last exit {rc}: {reason}",
            rc, reason, tail, False,
        )
        _record_lifecycle_event("llama_restart_exhausted", {"attempts": STATE.restart_count, "exit_code": rc})
        send_heartbeat_now(cfg)


def heartbeat_loop(cfg: Dict[str, Any]) -> None:
    base_interval = max(8, int(cfg.get("heartbeat_interval_sec", 12)))
    while not STOP_EVENT.is_set():
        try:
            refresh_wake_lock_if_due(cfg)
            # Keep foreground indicator updated without spamming Termux:API
            title, content = _notification_summary()
            update_foreground_notification(cfg, title, content)
            ok = send_heartbeat_now(cfg)
            if ok:
                wait_sec = float(base_interval)
            elif STATE.job_claim_auth_ok is False or STATE.credential_auth_ok is False:
                # Auth failure: check config hot-reload quickly via HB_WAKE_EVENT, avoid hammering 401
                wait_sec = min(30.0, max(12.0, float(base_interval) * 2.0))
            else:
                # Cloud unreachable: exponential backoff with jitter capped inside Studio's window
                n = min(6, max(1, STATE.consecutive_hb_failures))
                wait_sec = min(45.0, max(6.0, 4.0 * (1.6 ** n))) + random.uniform(0.2, 1.5)
                STATE.cloud_backoff_sec = round(wait_sec, 1)
        except Exception as exc:
            STATE.connected = False
            STATE.last_error = _redact_secrets(f"Heartbeat loop error: {exc}")
            print(f"[WARN] Heartbeat iteration failed (retrying): {STATE.last_error}")
            wait_sec = float(base_interval)
        if _sleep_interruptible(wait_sec, HB_WAKE_EVENT):
            break


def worker_loop(cfg: Dict[str, Any]) -> None:
    poll_sec = max(1.0, float(cfg.get("poll_interval_sec", 1.8)))
    max_restarts = max(0, int(cfg.get("max_restart_attempts", 3)))
    consecutive_errors = 0
    while not STOP_EVENT.is_set():
        try:
            _check_llama_liveness(cfg, max_restarts)
            if STOP_EVENT.is_set():
                break

            reload_node_token_if_changed(cfg)
            if not str(cfg.get("node_token") or "").strip():
                _sleep_interruptible(2.5, WORKER_WAKE_EVENT)
                continue

            # Flush any persisted completed responses before claiming new jobs (never drop answers across outages!)
            flush_pending_completions(cfg)

            # Always poll Studio for control commands (load_model / download_model / delete_model)
            # even when llama-server is stopped or failed — pass commands_only=True so we never steal chat jobs!
            commands_only = (not STATE.llama_running) or (STATE.paused_reason is not None)
            res = api_post(cfg, "/api/node/v1/jobs/claim", {"commands_only": commands_only}, timeout=12)
            if isinstance(res, dict):
                consecutive_errors = 0
                job = res.get("job")
                if job and job.get("id"):
                    execute_job(cfg, job)
                else:
                    if _sleep_interruptible(poll_sec if not commands_only else max(2.2, poll_sec), WORKER_WAKE_EVENT):
                        break
            else:
                consecutive_errors = min(7, consecutive_errors + 1)
                if STATE.job_claim_auth_ok is False:
                    backoff = min(30.0, 5.0 + consecutive_errors * 3.0)
                else:
                    backoff = min(30.0, poll_sec * (1.5 ** consecutive_errors)) + random.uniform(0.1, 0.8)
                if _sleep_interruptible(backoff, WORKER_WAKE_EVENT):
                    break
        except Exception as exc:
            consecutive_errors = min(7, consecutive_errors + 1)
            err_msg = _redact_secrets(str(exc))
            STATE.last_error = f"Worker loop error: {err_msg}"
            print(f"[WARN] Worker loop recovered from error (retrying): {err_msg}")
            if _sleep_interruptible(min(20.0, 2.0 * consecutive_errors), WORKER_WAKE_EVENT):
                break


def make_handler(cfg: Dict[str, Any]):
    class AndroidStatusHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, code: int, obj: Dict[str, Any]) -> None:
            raw = json.dumps(obj).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def _read_json(self) -> Optional[Dict[str, Any]]:
            length = int(self.headers.get("Content-Length") or "0")
            if length <= 0:
                return {}
            if length > 64 * 1024:
                self._send_json(400, {"error": "Invalid request size"})
                return None
            try:
                data = json.loads(self.rfile.read(length).decode("utf-8"))
                return data if isinstance(data, dict) else {}
            except Exception:
                self._send_json(400, {"error": "Invalid JSON body"})
                return None

        def do_POST(self) -> None:
            models_dir = Path(cfg["models_dir"])
            if self.path == "/api/local/model/load":
                body = self._read_json()
                if body is None:
                    return
                fname = sanitize_filename(str(body.get("filename") or ""))
                if not fname or not (models_dir / fname).is_file():
                    self._send_json(404, {"error": f"Model '{fname}' not found in {models_dir}."})
                    return
                ok = start_llama_server(cfg, models_dir / fname, is_auto_restart=False)
                send_heartbeat_now(cfg)
                if ok:
                    self._send_json(200, {"ok": True, "active_model": STATE.active_model, "context": STATE.active_context, "threads": STATE.active_threads})
                else:
                    self._send_json(500, {
                        "ok": False,
                        "error": STATE.last_error,
                        "exit_code": STATE.last_exit_code,
                        "exit_reason": STATE.last_exit_reason,
                        "stderr_tail": STATE.last_stderr_tail,
                    })
                return

            if self.path in ("/api/local/model/unload", "/api/local/runtime/stop"):
                stop_llama_server(user_requested=True)
                send_heartbeat_now(cfg)
                self._send_json(200, {"ok": True, "llama_running": False})
                return

            if self.path == "/api/local/model/verify":
                body = self._read_json()
                if body is None:
                    return
                fname = sanitize_filename(str(body.get("filename") or ""))
                p = models_dir / fname
                if not p.is_file():
                    self._send_json(404, {"error": f"Model '{fname}' not found."})
                    return
                digest = _sha256_file(p)
                mark_model_sha256_verified(fname, digest, p.stat().st_size)
                send_heartbeat_now(cfg)
                self._send_json(200, {"ok": True, "filename": fname, "sha256": digest})
                return

            if self.path == "/api/local/model/delete":
                body = self._read_json()
                if body is None:
                    return
                if not body.get("confirm"):
                    self._send_json(400, {"error": "Confirmation required to delete a model."})
                    return
                fname = sanitize_filename(str(body.get("filename") or ""))
                p = (models_dir / fname).resolve()
                if not str(p).startswith(str(models_dir.resolve()) + os.sep) or not p.is_file():
                    self._send_json(404, {"error": f"Model '{fname}' not found."})
                    return
                if STATE.active_model == fname:
                    stop_llama_server(user_requested=True)
                p.unlink()
                STATE.model_states.pop(fname, None)
                STATE.model_errors.pop(fname, None)
                STATE.sha256_models.pop(fname, None)
                send_heartbeat_now(cfg)
                self._send_json(200, {"ok": True, "deleted": fname})
                return

            if self.path == "/api/local/auth/reload":
                reloaded = reload_node_token_if_changed(cfg, force=True)
                _wake_all_loops()
                self._send_json(200, {
                    "ok": True,
                    "reloaded": reloaded,
                    "token_configured": bool(str(cfg.get("node_token") or "").strip()),
                    "llama_running": STATE.llama_running,
                })
                return

            if self.path != "/api/local/chat":
                self._send_json(404, {"error": "Not found"})
                return
            if not STATE.llama_running:
                detail = STATE.last_exit_reason or STATE.last_error or "No model is currently loaded. Select a compatible model below and click Load."
                if STATE.last_exit_code is not None:
                    detail = f"{detail} (exit code {STATE.last_exit_code})"
                self._send_json(503, {
                    "error": f"Local llama-server is not running: {detail}",
                    "exit_code": STATE.last_exit_code,
                    "exit_reason": STATE.last_exit_reason,
                    "stderr_tail": STATE.last_stderr_tail,
                })
                return
            if STATE.paused_reason:
                self._send_json(503, {"error": STATE.paused_reason})
                return
            body = self._read_json()
            if body is None:
                return
            prompt = str(body.get("prompt") or "").strip()
            if not prompt:
                self._send_json(400, {"error": "Empty prompt"})
                return
            try:
                hw = STATE.hardware or probe_hardware(models_dir, cfg)
                _, _, default_max_tok = resolve_effective_tuning(cfg, hw)
                max_tok = max(32, min(1536, int(body.get("max_tokens") or default_max_tok)))
                url = f"http://{cfg['llama_host']}:{cfg['llama_port']}/v1/chat/completions"
                started = time.time()
                req = urllib.request.Request(
                    url,
                    data=json.dumps({
                        "model": STATE.active_model or "android-local-gguf",
                        "messages": [{"role": "user", "content": prompt}],
                        "max_tokens": max_tok,
                        "temperature": 0.35,
                        "stream": False,
                    }).encode("utf-8"),
                    method="POST",
                    headers={"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(req, timeout=180) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                reply = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
                usage = data.get("usage") or {}
                comp_tok = int(usage.get("completion_tokens") or max(1, len(reply) // 4))
                elapsed = max(0.05, time.time() - started)
                tps = round(comp_tok / elapsed, 2)
                STATE.last_tok_per_sec = tps
                if STATE.active_model and comp_tok > 0:
                    mark_model_inference_verified(STATE.active_model, tps, int(elapsed * 1000))
                append_local_chat_history(prompt, reply, STATE.active_model or "local", tps, int(elapsed * 1000))
                self._send_json(200, {
                    "reply": reply,
                    "model": STATE.active_model,
                    "mode": "offline_local",
                    "tokens": comp_tok,
                    "tokens_per_sec": tps,
                    "latency_ms": int(elapsed * 1000),
                })
            except Exception as exc:
                self._send_json(500, {"error": _redact_secrets(str(exc))})

        def do_GET(self) -> None:
            if self.path == "/api/local/status":
                hw = STATE.hardware or probe_hardware(Path(cfg["models_dir"]), cfg, fast_cache=True)
                self._send_json(200, {
                    "version": VERSION,
                    "connected": STATE.connected,
                    "local_inference_ready": bool(STATE.llama_running and STATE.active_model and STATE.paused_reason is None),
                    "last_heartbeat_ok_at": STATE.last_heartbeat_ok_at,
                    "cloud_backoff_sec": STATE.cloud_backoff_sec,
                    "consecutive_hb_failures": STATE.consecutive_hb_failures,
                    "credential_auth_ok": STATE.credential_auth_ok,
                    "job_claim_auth_ok": STATE.job_claim_auth_ok,
                    "last_claim_ok_at": STATE.last_claim_ok_at,
                    "last_auth_error": _redact_secrets(str(STATE.last_auth_error or "")) or None,
                    "last_auth_failure_at": STATE.last_auth_failure_at,
                    "supervised": STATE.supervised,
                    "supervisor_active": STATE.supervisor_active,
                    "wake_lock_active": STATE.wake_lock_active,
                    "foreground_notification_active": STATE.notification_active,
                    "termux_wake_lock_available": bool(shutil.which("termux-wake-lock")),
                    "termux_notification_available": bool(shutil.which("termux-notification")),
                    "active_job_id": STATE.active_job_id,
                    "active_job_tokens": STATE.active_job_tokens,
                    "pending_completions_count": STATE.pending_completions_count,
                    "boot_recovery_enabled": BOOT_SCRIPT_PATH.is_file(),
                    "llama_running": STATE.llama_running,
                    "runtime_phase": STATE.runtime_phase,
                    "active_model": STATE.active_model,
                    "active_threads": STATE.active_threads,
                    "active_context": STATE.active_context,
                    "paused_reason": STATE.paused_reason,
                    "last_tok_per_sec": STATE.last_tok_per_sec,
                    "last_error": _redact_secrets(str(STATE.last_error or "")) or None,
                    "last_exit_code": STATE.last_exit_code,
                    "last_exit_reason": _redact_secrets(str(STATE.last_exit_reason or "")) or None,
                    "last_stderr_tail": _redact_secrets(str(STATE.last_stderr_tail or ""))[:800] or None,
                    "restart_count": STATE.restart_count,
                    "auto_restart_allowed": STATE.auto_restart_allowed,
                    "log_tail": _read_log_tail(LOGS_DIR / "llama-server.log", 1000),
                    "completed_requests": STATE.completed_requests,
                    "failed_requests": STATE.failed_requests,
                    "hardware": hw,
                    "models": _scan_models_cached(Path(cfg["models_dir"]), hw),
                })
                return
            hw = STATE.hardware or {}
            compat = hw.get("compatibility") or {}
            bp = hw.get("build_profile") or {}
            studio_url = html.escape(str(cfg.get("server_url") or "https://hambaktech.com.ng"))
            cloud_badge = "AUTH REQUIRED" if (STATE.job_claim_auth_ok is False or STATE.credential_auth_ok is False) else ("STUDIO SYNCED" if STATE.connected else "CLOUD OFFLINE")
            cloud_bg = "#ef4444" if cloud_badge == "AUTH REQUIRED" else ("#10b981" if STATE.connected else "#f59e0b")
            local_badge = "LOCAL AI READY" if (STATE.llama_running and STATE.active_model and not STATE.paused_reason) else ("ERROR" if STATE.runtime_phase == "error" else "LOCAL STANDBY")
            local_bg = "#3b82f6" if local_badge == "LOCAL AI READY" else ("#ef4444" if local_badge == "ERROR" else "#64748b")
            bat = hw.get("battery_pct")
            bat_str = f"{bat}%" + (" (charging)" if hw.get("charging") else "") if bat is not None else "n/a"
            temp_str = f" · {hw['thermal_c']}°C ({hw.get('thermal_status')})" if hw.get("thermal_c") is not None else ""
            err_html = ""
            if STATE.last_error:
                err_html = (
                    f"<div class='card' style='border-color:rgba(248,113,113,.45);background:#251717'>"
                    f"<strong style='color:#fca5a5'>Runtime Diagnostic</strong>"
                    f"<p style='font-size:12px;color:#fecaca;margin:6px 0'>{html.escape(str(STATE.last_error))}</p>"
                    + (f"<pre style='font-size:11px;color:#fca5a5;max-height:160px;overflow:auto'>{html.escape(str(STATE.last_stderr_tail))}</pre>" if STATE.last_stderr_tail else "")
                    + "</div>"
                )
            pause_html = f"<p style='color:#fbbf24;font-size:12px'><strong>Paused:</strong> {html.escape(STATE.paused_reason)}</p>" if STATE.paused_reason else ""
            model_rows = ""
            for m in _scan_models_cached(Path(cfg["models_dir"]), hw):
                fn = html.escape(m["filename"])
                fn_js = html.escape(json.dumps(m["filename"]), quote=True)
                st = html.escape(str(m.get("lifecycle_state") or "downloaded"))
                fit_lbl = html.escape(str((m.get("fit") or {}).get("label") or ""))
                loaded_here = (STATE.active_model == m["filename"] and STATE.llama_running)
                btn = (
                    f"<button class='sec' onclick='unloadModel()'>Unload</button>"
                    if loaded_here
                    else f"<button onclick='loadModel({fn_js})'>Load</button>"
                )
                sha_tag = " · sha256✓" if m.get("sha256_verified") else ""
                inf_tag = " · inf✓" if m.get("inference_verified") else ""
                model_rows += (
                    f"<li style='margin-bottom:10px'><code>{fn}</code> — {m['size_mb']} MB · {html.escape(str(m.get('quantization') or '?'))} · "
                    f"<strong>{st}{sha_tag}{inf_tag}</strong> · <span style='color:#9aa0a6'>{fit_lbl}</span><br>"
                    f"{btn} <button class='sec' onclick='verifyModel({fn_js})'>Verify SHA-256</button> "
                    f"<button class='danger' onclick='delModel({fn_js})'>Delete</button></li>"
                )
            if not model_rows:
                model_rows = "<li>No .gguf models downloaded yet. Download one from Private AI Studio or run <code>python3 hambak_android_node.py download 1</code>.</li>"
            bdiag = STATE.backend_diag_cache or {}
            b_cnt = len(bdiag.get("cpu_backends_installed") or [])
            b_coloc = bool(bdiag.get("backends_colocated_with_exe"))
            backends_lbl = f"{b_cnt} in bin/" if (b_cnt > 0 and b_coloc) else (f"{b_cnt} misplaced" if b_cnt > 0 else "Not checked")
            inf_ver_lbl = "YES" if STATE.verified_models else "Not yet verified"
            bg_lbl = f"Sup:{'ON' if STATE.supervisor_active else 'OFF'} · Wake:{'ON' if STATE.wake_lock_active else 'OFF'} · Notif:{'ON' if STATE.notification_active else 'OFF'}"
            page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>HAMBAK Android AI Diagnostics v{KIT_VERSION}</title>
<style>
*{{box-sizing:border-box}}body{{margin:0;background:#131314;color:#e3e3e3;font-family:system-ui,-apple-system,sans-serif;padding:clamp(12px,3vw,24px);max-width:980px;margin-inline:auto}}
.card{{background:#1e1f20;border:1px solid rgba(255,255,255,.09);border-radius:16px;padding:16px;margin-bottom:14px}}
.badge{{display:inline-block;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;color:#0b1116;margin-left:6px}}
.grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;font-size:12px}}
.stat{{background:#131314;border-radius:10px;padding:9px 11px;word-break:break-word}}.stat span{{display:block;color:#8e918f;font-size:10px;text-transform:uppercase;margin-bottom:2px}}
textarea{{width:100%;background:#131314;color:#fff;border:1px solid rgba(255,255,255,.15);border-radius:12px;padding:12px;font:inherit;min-height:92px}}
button{{margin:8px 4px 0 0;min-height:36px;background:#2f6fed;color:#fff;border:0;border-radius:9px;padding:7px 13px;font-weight:600;cursor:pointer;font-size:12px}}
button.sec{{background:#2e3033;color:#e3e3e3}}button.danger{{background:#7f1d1d;color:#fecaca}}
pre{{white-space:pre-wrap;word-break:break-word;background:#131314;border-radius:10px;padding:12px;font-size:13px;min-height:52px}}
code{{background:#131314;padding:1px 5px;border-radius:5px;font-size:11.5px}}ul{{margin:8px 0 0;padding-left:18px;font-size:12.5px;line-height:1.5}}
a{{color:#8ab4f8}}
@media(min-width:720px){{.layout{{display:grid;grid-template-columns:1.1fr .9fr;gap:14px;align-items:start}}}}
</style></head><body>
<h2>HAMBAK Android AI Diagnostics v{KIT_VERSION} <span class="badge" style="background:{cloud_bg}">{cloud_badge}</span><span class="badge" style="background:{local_bg}">{local_badge}</span></h2>
<p style="font-size:12.5px;color:#9aa0a6;margin:0 0 12px">Primary chat workspace: <a href="{studio_url}">HAMBAK Private AI Studio</a>. Local inference stays active even when Studio is temporarily unreachable.</p>
{pause_html}{err_html}
<div class="layout"><div class="card"><strong>Direct On-Device Chat (Offline Local)</strong>
<p style="font-size:12px;color:#9aa0a6;margin:4px 0 10px">Runs strictly on this phone. Works without internet. Zero cloud API fallback.</p>
<textarea id="p" placeholder="Ask your on-device AI anything..."></textarea>
<div><button id="b" onclick="send()">Send to Device AI</button><button class="sec" onclick="unloadModel()">Stop Runtime</button><button class="sec" onclick="location.reload()">Refresh</button></div>
<div id="m" style="font-size:11.5px;color:#8e918f;margin-top:8px"></div><pre id="out">Ready.</pre></div>
<div><div class="card"><div class="grid">
<div class="stat"><span>Device</span>{html.escape(str(hw.get('device_model') or hw.get('abi') or 'Android'))}</div>
<div class="stat"><span>Profile</span>{html.escape(str(bp.get('profile_id') or 'n/a'))}</div>
<div class="stat"><span>Loaded Model</span>{html.escape(str(STATE.active_model if STATE.llama_running else 'None loaded'))}</div>
<div class="stat"><span>Background</span>{html.escape(bg_lbl)}</div>
<div class="stat"><span>Physical RAM</span>{html.escape(str(hw.get('ram_free_gb')))} / {html.escape(str(hw.get('ram_total_gb')))} GB</div>
<div class="stat"><span>Storage Free</span>{html.escape(str(hw.get('disk_free_gb')))} GB</div>
<div class="stat"><span>Power / Thermal</span>{html.escape(bat_str + temp_str)}</div>
<div class="stat"><span>CPU Backends</span>{html.escape(backends_lbl)}</div>
<div class="stat"><span>GGUF Verified</span>{html.escape(inf_ver_lbl)}</div>
<div class="stat"><span>Last Sync</span>{html.escape(str(STATE.last_heartbeat_ok_at or 'never'))}</div>
<div class="stat"><span>Compatibility</span>{html.escape(str(compat.get('status') or 'unknown').upper())}</div>
<div class="stat"><span>Last Speed</span>{html.escape(str(STATE.last_tok_per_sec or '—'))} tok/s</div>
</div></div><div class="card"><strong>Local Models</strong><ul>{model_rows}</ul></div></div></div>
<script>
async function act(url,body){{const m=document.getElementById('m');m.textContent='Working...';const r=await fetch(url,{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify(body||{{}})}});const d=await r.json();if(!r.ok)alert(d.error||'Action failed');else location.reload();}}
function loadModel(f){{act('/api/local/model/load',{{filename:f}});}}
function unloadModel(){{act('/api/local/model/unload',{{}});}}
function verifyModel(f){{act('/api/local/model/verify',{{filename:f}});}}
function delModel(f){{if(confirm('Delete '+f+' from this device?'))act('/api/local/model/delete',{{filename:f,confirm:true}});}}
async function send(){{const b=document.getElementById('b'),o=document.getElementById('out'),m=document.getElementById('m');const p=document.getElementById('p').value.trim();if(!p)return;b.disabled=true;o.textContent='Thinking on device...';m.textContent='';try{{const r=await fetch('/api/local/chat',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{prompt:p}})}});const d=await r.json();if(!r.ok)throw new Error(d.error||'Failed');o.textContent=d.reply||'(empty)';m.textContent='OFFLINE LOCAL · '+d.model+' · '+d.tokens+' tok · '+d.tokens_per_sec+' tok/s · '+d.latency_ms+' ms';}}catch(e){{o.textContent='Error: '+e.message;}}finally{{b.disabled=false;}}}}
</script></body></html>"""
            raw = page.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

    return AndroidStatusHandler


def fetch_remote_models(cfg: Dict[str, Any]) -> List[Dict[str, Any]]:
    if not cfg.get("node_token"):
        print("[ERROR] Missing node_token in config.json.")
        sys.exit(1)
    res = api_request(cfg, "GET", "/api/node/v1/models", timeout=20)
    if not res or not isinstance(res.get("models"), list):
        print(f"[ERROR] Could not fetch model library: {STATE.last_error or 'unknown'}")
        sys.exit(1)
    return res["models"]


def print_probe_report(hw: Dict[str, Any], cfg: Dict[str, Any]) -> None:
    compat = hw.get("compatibility") or {}
    bp = hw.get("build_profile") or {}
    print(f"=== HAMBAK Android AI v{KIT_VERSION} Hardware & Compatibility ===")
    print(f"Status:        {str(compat.get('status', 'unknown')).upper()}")
    print(f"Device:        {hw.get('device_model') or 'Generic Android/Linux'} ({hw.get('form_factor')})")
    print(f"SoC / Arch:    {hw.get('soc_model') or 'unknown'} | Arch: {hw.get('cpu_arch')} | ABI: {hw.get('abi')}")
    print(f"Android:       {hw.get('android_version') or 'n/a'} (SDK {hw.get('sdk_int') or 'n/a'})")
    print(f"CPU Features:  {', '.join(hw.get('cpu_features') or ['baseline'])}")
    print(f"Build Profile: {bp.get('profile_id')} — {bp.get('label')}")
    print(f"Physical RAM:  {hw.get('ram_free_gb')} GB free / {hw.get('ram_total_gb')} GB total")
    if hw.get("swap_total_gb"):
        print(f"Extended/Swap: {hw.get('swap_total_gb')} GB (excluded from sizing)")
    print(f"Storage Free:  {hw.get('disk_free_gb')} GB / {hw.get('storage_total_gb')} GB total")
    exe = find_llama_server(cfg)
    print(f"llama-server:  {exe if exe else 'NOT FOUND'}")
    for blk in compat.get("blockers") or []:
        print(f"[UNSUPPORTED]  {blk}")
    for wrn in compat.get("warnings") or []:
        print(f"[WARNING]      {wrn}")


def cmd_verify_runtime(cfg: Dict[str, Any], as_json: bool = False, skip_exec: bool = False) -> None:
    exe = find_llama_server(cfg)
    info = verify_llama_binary(exe, cfg, skip_exec=skip_exec)
    if as_json:
        print(json.dumps(info, indent=2))
    else:
        status = "PASS" if info.get("overall_ok") else "FAIL"
        print(f"Runtime Verification: {status}")
        print(f"  Executable     : {info.get('path') or 'NOT FOUND'}")
        print(f"  Binary Kind    : {info.get('binary_kind')} ({info.get('size_bytes', 0)} bytes, ELF={info.get('elf_arch') or '?'})")
        print(
            f"  Engine Total   : {info.get('total_engine_mb', 0)} MB "
            f"({len(info.get('core_libs_found') or [])} core libs + "
            f"{len(info.get('cpu_backends_installed') or [])} CPU backends installed in {info.get('cpu_backends_dir') or 'none'}/)"
        )
        print(f"  Co-located     : {'YES' if info.get('backends_colocated_with_exe') else 'NO'}")
        print(f"  Library Paths  : {', '.join(info.get('search_dirs') or []) or '(none)'}")
        ck = info.get("checksum_verified")
        print(f"  SHA-256 Check  : {'PASS (all files match)' if ck is True else ('FAIL' if ck is False else 'N/A (no bundle manifest)')}")
        if not skip_exec:
            print(f"  --version      : {'PASS' if info.get('version_ok') else 'FAIL'} {info.get('version_output') or ''}".strip())
            print(f"  --help startup : {'PASS' if info.get('startup_ok') else 'FAIL'}")
            bl = info.get("backend_load_ok")
            bl_lbl = "PASS" if bl is True else ("FAIL" if bl is False else "PENDING (run test-local to confirm GGUF inference)")
            bl_extra = f" ({info.get('loaded_backend_name')})" if info.get("loaded_backend_name") else ""
            print(f"  Backend Load   : {bl_lbl}{bl_extra}")
        print(f"  GGUF Inference : {'VERIFIED' if info.get('gguf_inference_verified') else 'NOT VERIFIED (run test-local)'}")
        if info.get("missing_libs"):
            print(f"  Missing Libs   : {', '.join(info['missing_libs'])}")
        if info.get("termux_only_deps"):
            print(f"  Termux Deps    : {', '.join(info['termux_only_deps'])}")
        if info.get("checksum_mismatches"):
            print(f"  Mismatches     : {', '.join(info['checksum_mismatches'][:8])}")
        if info.get("backend_warning"):
            print(f"  Warning        : {info['backend_warning']}")
        if info.get("error"):
            print(f"  Error          : {info['error']}")
    if not info.get("overall_ok"):
        sys.exit(1)


def _starter_model_hint(ram_free_gb: Optional[float]) -> str:
    if ram_free_gb is None:
        return "Start with a small 0.5B–1.5B Q4_K_M model after checking free physical RAM."
    if ram_free_gb < 1.8:
        return f"Only {ram_free_gb:.1f} GB physical RAM free right now — close background apps first or use SmolLM2-360M-Q4_K_M (~270 MB)."
    if ram_free_gb < 3.0:
        return f"{ram_free_gb:.1f} GB physical RAM free right now — recommended starter: Qwen2.5-0.5B-Q4_K_M (~400 MB) or SmolLM2-1.7B-Q4_K_M (~1.05 GB). Avoid 4B+ models."
    return f"{ram_free_gb:.1f} GB physical RAM free — recommended starter: Qwen2.5-1.5B-Q4_K_M (~1.0 GB) or Llama-3.2-3B-Q4_K_M (~2.0 GB)."


def cmd_diag(cfg: Dict[str, Any], as_json: bool = False) -> None:
    models_dir = Path(cfg["models_dir"])
    hw = probe_hardware(models_dir, cfg)
    exe = find_llama_server(cfg)
    sup_pid = _read_pid_file(SUPERVISOR_PID_PATH)
    sup_alive = bool(sup_pid and _pid_alive(sup_pid) and "hambak_android_node" in _pid_cmdline(sup_pid))
    report = {
        "version": VERSION,
        "generated_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "base_dir": str(BASE_DIR),
        "config_present": CONFIG_PATH.exists(),
        "node_token_configured": bool(cfg.get("node_token")),
        "background": {
            "supervisor_running": sup_alive,
            "supervisor_pid": sup_pid if sup_alive else None,
            "stop_flag_present": _stop_flag_present(),
            "boot_recovery_enabled": BOOT_SCRIPT_PATH.is_file(),
            "recent_lifecycle_events": _read_recent_lifecycle_events(12),
        },
        "hardware": hw,
        "runtime_binary": verify_llama_binary(exe, cfg),
        "models": scan_models(models_dir, hw=hw),
        "verified_models": load_verified_models(),
        "log_tail": _read_log_tail(LOGS_DIR / "llama-server.log", 600),
    }
    if as_json:
        print(json.dumps(report, indent=2))
    else:
        print_probe_report(hw, cfg)
        rb = report["runtime_binary"]
        print(
            f"Runtime Check: overall_ok={rb.get('overall_ok')} kind={rb.get('binary_kind')} "
            f"elf={rb.get('elf_arch')} exe={rb.get('size_bytes', 0)}B "
            f"engine_total={rb.get('total_engine_mb', 0)}MB "
            f"core_libs={len(rb.get('core_libs_found') or [])} "
            f"cpu_backends_installed={len(rb.get('cpu_backends_installed') or [])} "
            f"backends_dir={rb.get('cpu_backends_dir') or 'none'} "
            f"colocated={rb.get('backends_colocated_with_exe')} "
            f"backend_load_ok={rb.get('backend_load_ok')} "
            f"inference_verified={rb.get('gguf_inference_verified')} "
            f"checksum={rb.get('checksum_verified')} "
            f"version_ok={rb.get('version_ok')} startup_ok={rb.get('startup_ok')}"
        )
        if rb.get("loaded_backend_name"):
            print(f"[BACKEND LOAD] {rb.get('loaded_backend_name')} ({rb.get('loaded_backend_path') or ''})")
        if rb.get("backend_warning"):
            print(f"[BACKEND WARN] {rb['backend_warning']}")
        if rb.get("missing_libs"):
            print(f"[MISSING LIBS] {', '.join(rb['missing_libs'])}")
        if rb.get("termux_only_deps"):
            print(f"[TERMUX DEPS]  {', '.join(rb['termux_only_deps'])}")
        if rb.get("error"):
            print(f"[RUNTIME ERR]  {rb['error']}")
        print(f"Models Found:  {len(report['models'])}")
        if not report["models"]:
            print(f"  (No .gguf models downloaded yet.) {_starter_model_hint(hw.get('ram_free_gb'))}")
        for m in report["models"]:
            print(f"  - {m['filename']} ({m['size_mb']} MB, {m.get('quantization') or '?'}, {m['lifecycle_state']})")


def cmd_models(cfg: Dict[str, Any], as_json: bool = False) -> None:
    models_dir = Path(cfg["models_dir"])
    hw = probe_hardware(models_dir, cfg)
    local = scan_models(models_dir, hw=hw)
    remote: List[Dict[str, Any]] = []
    if cfg.get("node_token"):
        remote = fetch_remote_models(cfg)
    if as_json:
        print(json.dumps({"local": local, "library": remote, "hardware": hw}, indent=2))
        return
    print(f"=== Local Models ({len(local)}) in {models_dir} ===")
    for m in local:
        print(f"  - {m['filename']} ({m['size_mb']} MB, {m.get('quantization') or '?'}) [{m['lifecycle_state']}] {m['fit']['label']}")
    if remote:
        print(f"\n=== HAMBAK Library ({len(remote)}) ===")
        for idx, m in enumerate(remote, 1):
            sb = int(m.get("actual_size_bytes") or m.get("size_bytes") or 0)
            fit = evaluate_model_fit(sb, hw.get("ram_total_gb"), hw.get("ram_free_gb"), int(hw.get("recommended_context") or 1024), bool(m.get("is_mmproj")))
            state = "downloadable" if (m.get("download_ready") and fit["compatible"]) else "unsupported"
            print(f"[{idx}] {m.get('name') or m.get('original_filename')} ({round(sb/(1024**2),1)} MB) | {state} | {fit['label']}")


def cmd_download(cfg: Dict[str, Any], target: str) -> None:
    hw = probe_hardware(Path(cfg["models_dir"]), cfg)
    models = fetch_remote_models(cfg)
    chosen = None
    if target.isdigit():
        idx = int(target) - 1
        if 0 <= idx < len(models):
            chosen = models[idx]
    if chosen is None:
        chosen = next((m for m in models if str(m.get("id")) == target or str(m.get("original_filename")) == target), None)
    if not chosen or not chosen.get("download_ready"):
        print(f"[ERROR] Model '{target}' not found or not ready on server.")
        sys.exit(1)
    expected_bytes = int(chosen.get("actual_size_bytes") or chosen.get("size_bytes") or 0)
    models_dir = Path(cfg["models_dir"])
    models_dir.mkdir(parents=True, exist_ok=True)
    free_bytes = shutil.disk_usage(str(models_dir)).free
    if expected_bytes > 0 and free_bytes < expected_bytes + (512 * 1024 * 1024):
        print("[ERROR] Insufficient free storage for download + 512 MB safety buffer.")
        sys.exit(1)
    fname = sanitize_filename(str(chosen.get("original_filename") or f"{chosen['id']}.gguf"))
    if not fname.lower().endswith(".gguf"):
        fname += ".gguf"
    dest = models_dir / fname
    dl_path = str(chosen.get("download_endpoint") or f"/api/node/v1/models/{urllib.parse.quote(str(chosen['id']))}/download")
    url = f"{str(cfg['server_url']).rstrip('/')}{dl_path}"
    dl_headers, dl_tok_err = _build_auth_headers(cfg)
    if dl_tok_err:
        print(f"[AUTH] Invalid node_token in config.json ({dl_tok_err}).")
        sys.exit(1)
    ok, msg = download_with_resume(
        url, dest,
        dl_headers,
        expected_bytes=expected_bytes,
        expected_sha256=str(chosen.get("checksum_sha256") or ""),
    )
    if not ok:
        print(f"[ERROR] {msg}")
        sys.exit(1)
    actual_sha = str(chosen.get("checksum_sha256") or "") or _sha256_file(dest)
    mark_model_sha256_verified(fname, actual_sha, dest.stat().st_size)
    print(f"[OK] {msg}")


def cmd_test_local(cfg: Dict[str, Any], model_arg: Optional[str] = None) -> None:
    models_dir = Path(cfg["models_dir"])
    hw = probe_hardware(models_dir, cfg)
    STATE.hardware = hw
    models = scan_models(models_dir, hw=hw)
    chosen: Optional[Path] = None
    if model_arg:
        cand = Path(model_arg)
        if not cand.is_absolute() and not cand.is_file():
            cand = models_dir / cand
        chosen = cand
    else:
        compat_models = [m for m in models if m.get("standalone_llm") and (m.get("fit") or {}).get("compatible")]
        compat_models.sort(key=lambda m: float(m.get("size_bytes") or 0))
        if compat_models:
            chosen = Path(compat_models[0]["path"])
        else:
            fallback = next((m for m in models if m.get("standalone_llm")), None)
            if fallback:
                print(f"[WARN] No model currently fits free physical RAM comfortably; attempting '{fallback['filename']}'.")
                chosen = Path(fallback["path"])
    if not chosen or not chosen.is_file():
        print(f"[ERROR] No standalone .gguf model found in {models_dir} to test.")
        sys.exit(1)
    if not start_llama_server(cfg, chosen):
        print(f"[ERROR] Failed to start llama-server: {STATE.last_error}")
        sys.exit(1)
    try:
        url = f"http://{cfg['llama_host']}:{cfg['llama_port']}/v1/chat/completions"
        started = time.time()
        req = urllib.request.Request(
            url,
            data=json.dumps({
                "model": chosen.name,
                "messages": [{"role": "user", "content": "Reply with OK and one short sentence confirming local inference."}],
                "max_tokens": 48,
                "temperature": 0.2,
                "stream": False,
            }).encode("utf-8"),
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        reply = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        comp_tok = int((data.get("usage") or {}).get("completion_tokens") or max(1, len(reply) // 4))
        elapsed = max(0.05, time.time() - started)
        tps = round(comp_tok / elapsed, 2)
        mark_model_inference_verified(chosen.name, tps, int(elapsed * 1000))
        print(f"[OK] Local inference verified: {chosen.name} ({comp_tok} tok, {tps} tok/s, {int(elapsed*1000)} ms)")
        print(f"     Reply: {reply.strip()[:240]}")
    finally:
        stop_llama_server()


def cmd_uninstall(purge_models: bool = False) -> None:
    stop_llama_server()
    release_wake_lock()
    removed = []
    for rel in ("bin", "bin.bak", "lib", "logs", "config.json", "local_chat_history.json", "inference_verified_models.json"):
        p = BASE_DIR / rel
        if p.is_dir():
            shutil.rmtree(p, ignore_errors=True)
            removed.append(rel)
        elif p.exists():
            p.unlink(missing_ok=True)
            removed.append(rel)
    if purge_models:
        mp = DEFAULT_MODELS_DIR
        if mp.is_dir():
            shutil.rmtree(mp, ignore_errors=True)
            removed.append("models")
    print(f"[OK] Uninstalled runtime artifacts: {', '.join(removed) or 'none present'}.")
    if not purge_models:
        print("[INFO] Downloaded models in ./models were preserved. Pass --purge-models to remove them.")


def _iter_supervisor_pids() -> List[int]:
    pids: List[int] = []
    proc_root = Path("/proc")
    if proc_root.is_dir():
        for entry in proc_root.iterdir():
            if not entry.name.isdigit():
                continue
            pid = int(entry.name)
            if pid <= 1 or pid == os.getpid():
                continue
            cmd = _pid_cmdline(pid)
            if "hambak_android_node" in cmd and " supervise" in cmd:
                pids.append(pid)
    return pids


def _iter_agent_pids() -> List[int]:
    pids: List[int] = []
    proc_root = Path("/proc")
    if proc_root.is_dir():
        for entry in proc_root.iterdir():
            if not entry.name.isdigit():
                continue
            pid = int(entry.name)
            if pid <= 1 or pid == os.getpid():
                continue
            cmd = _pid_cmdline(pid)
            if "hambak_android_node" in cmd and any(tok in cmd for tok in (" run", " start")):
                pids.append(pid)
    return pids


def _fetch_local_status(cfg: Dict[str, Any], timeout: float = 3.0) -> Optional[Dict[str, Any]]:
    status_port = int(cfg.get("status_port", 8090))
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{status_port}/api/local/status", timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def _build_detached_env() -> Dict[str, str]:
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    lib_paths = [str(BASE_DIR / "bin"), str(BASE_DIR / "lib")]
    if env.get("HAMBAK_ALLOW_TERMUX_LIBS") == "1" and env.get("PREFIX"):
        pref_lib = os.path.join(env["PREFIX"], "lib")
        if os.path.isdir(pref_lib):
            lib_paths.append(pref_lib)
    existing_ld = env.get("LD_LIBRARY_PATH", "")
    env["LD_LIBRARY_PATH"] = ":".join(lib_paths + ([existing_ld] if existing_ld else []))
    if env.get("GGML_BACKEND_PATH") and not os.path.isfile(env["GGML_BACKEND_PATH"]):
        env.pop("GGML_BACKEND_PATH", None)
    return env


def _rotate_node_log_if_large(log_path: Path) -> None:
    try:
        if log_path.exists() and log_path.stat().st_size > 5 * 1024 * 1024:
            prev = LOGS_DIR / "node.log.prev"
            log_path.replace(prev)
    except Exception:
        pass


def cmd_battery_guide() -> None:
    mfg = (getprop("ro.product.manufacturer") or "").strip().lower()
    sdk_raw = getprop("ro.build.version.sdk")
    sdk = int(sdk_raw) if sdk_raw.isdigit() else 0
    print("=== Android Background & Battery Optimization Guide ===")
    print("Required so Android does not suspend Termux when minimized or screen-off:")
    print("1. Termux App Info -> Battery -> select 'Unrestricted' (or 'No restrictions').")
    print("2. Termux App Info -> disable 'Pause app activity if unused' / 'Remove permissions if unused'.")
    print("3. Lock Termux in Recent Apps (swipe up -> tap icon or pull down -> Lock).")
    print("4. Keep Termux's persistent notification enabled (shows wake-lock is held).")
    if sdk >= 31:
        print("5. Android 12+ Phantom Process Killer: if background kills persist, disable child-process")
        print("   restrictions via Developer Options -> 'Disable child process restrictions' (Android 14+).")
    if any(k in mfg for k in ("tecno", "infinix", "itel", "transsion")):
        print("6. TECNO/Infinix/Transsion (HiOS/XOS): Phone Master -> Auto-start management -> Allow Termux;")
        print("   Battery Lab -> Advanced Settings -> disable battery optimization for Termux & Termux:API.")
    elif any(k in mfg for k in ("xiaomi", "redmi", "poco")):
        print("6. Xiaomi/Redmi/POCO (MIUI/HyperOS): Termux -> Autostart ON; Battery saver -> 'No restrictions'.")
    elif "samsung" in mfg:
        print("6. Samsung (One UI): Settings -> Battery -> Background usage limits -> Never sleeping apps -> add Termux.")
    elif any(k in mfg for k in ("oppo", "realme", "oneplus")):
        print("6. Oppo/Realme/OnePlus (ColorOS/OxygenOS): Allow background activity & Auto-launch for Termux.")
    elif any(k in mfg for k in ("huawei", "honor")):
        print("6. Huawei/Honor: App launch -> Termux -> Manage manually -> enable Auto-launch, Secondary launch & Run in background.")
    print("Note: Android 'Force Stop' or user task-kill always stops any non-system app until reopened.")


def _detect_termux_boot_app() -> Dict[str, Any]:
    """Best-effort, non-root detection of the com.termux.boot companion app on Android."""
    pkg = "com.termux.boot"
    is_android = (
        Path("/system/build.prop").exists()
        or bool(os.environ.get("TERMUX_VERSION"))
        or str(os.environ.get("PREFIX", "")).startswith("/data/data/com.termux")
    )
    if not is_android:
        return {
            "status": "not_android",
            "installed": False,
            "detection_method": "platform_check",
            "note": "Not running inside Android/Termux.",
        }

    # Check data directory existence (works on some builds without pm visibility)
    try:
        if Path(f"/data/data/{pkg}").exists():
            return {
                "status": "installed",
                "installed": True,
                "detection_method": "data_dir",
                "note": "Termux:Boot app directory detected.",
            }
    except PermissionError:
        # On Android 11+ SELinux/scoped data often raises EACCES when the directory exists.
        pass
    except Exception:
        pass

    # Try Android package manager commands (may be hidden on Android 11+ due to package visibility)
    pm_cmds = [
        (["cmd", "package", "path", pkg], "cmd_package_path"),
        (["pm", "path", pkg], "pm_path"),
        (["pm", "list", "packages", pkg], "pm_list"),
    ]
    saw_permission_err = False
    for argv, method in pm_cmds:
        if not shutil.which(argv[0]):
            continue
        try:
            res = subprocess.run(argv, capture_output=True, text=True, timeout=4.0)
            out = ((res.stdout or "") + "\n" + (res.stderr or "")).strip()
            if f"package:{pkg}" in out or "package:/" in out:
                return {
                    "status": "installed",
                    "installed": True,
                    "detection_method": method,
                    "note": "Termux:Boot companion app detected via Android package manager.",
                }
            if any(k in out.lower() for k in ("permission", "securityexception", "denied", "not allowed")):
                saw_permission_err = True
        except Exception:
            continue

    if saw_permission_err:
        return {
            "status": "unknown_visibility",
            "installed": None,
            "detection_method": "restricted_pm",
            "note": "Android restricted package visibility; confirm Termux:Boot is installed manually.",
        }
    return {
        "status": "missing_or_unverified",
        "installed": False,
        "detection_method": "pm_and_fs",
        "note": "Termux:Boot companion app was not detected (not installed or hidden by Android 11+).",
    }


def _print_termux_boot_install_guide() -> None:
    print("Termux:Boot setup instructions (required for auto-start after Android restart):")
    print("  1. Install the 'Termux:Boot' app from the SAME source as Termux:")
    print("     - F-Droid: https://f-droid.org/packages/com.termux.boot/")
    print("     - GitHub : https://github.com/termux/termux-boot/releases")
    print("     (Do NOT mix Play Store and F-Droid/GitHub builds — signatures differ.)")
    print("  2. Open Termux:Boot ONCE from your app drawer so Android registers its boot receiver.")
    print("  3. Set Battery -> 'Unrestricted' (and allow Auto-start) for BOTH Termux and Termux:Boot.")
    print("  4. Restart Android once, wait ~15s, then check: cat ~/hambak-ai/logs/boot.log")


def _resolve_boot_app_dir_expr() -> Tuple[Path, str]:
    """Return (actual_base_dir, shell_expr) preferring $HOME/hambak-ai when installed under HOME."""
    base_resolved = BASE_DIR.resolve()
    home_resolved = Path.home().resolve()
    try:
        rel = base_resolved.relative_to(home_resolved)
        rel_str = rel.as_posix()
        if rel_str and rel_str != ".":
            return base_resolved, f"$HOME/{rel_str}"
        return base_resolved, "$HOME"
    except ValueError:
        base_esc = str(base_resolved).replace("\\", "\\\\").replace('"', '\\"')
        return base_resolved, base_esc


def _build_boot_script_content(boot_delay_sec: int = 8) -> str:
    """Build an idempotent, zero-secret Termux:Boot launcher script using LF endings."""
    delay = max(3, min(60, int(boot_delay_sec)))
    base_resolved, app_dir_expr = _resolve_boot_app_dir_expr()
    home_fallback = str(Path.home().resolve()).replace("\\", "\\\\").replace('"', '\\"')
    prefix_val = os.environ.get("PREFIX") or "/data/data/com.termux/files/usr"
    prefix_esc = prefix_val.replace("\\", "\\\\").replace('"', '\\"')
    shebang = "#!/data/data/com.termux/files/usr/bin/sh"
    lines = [
        shebang,
        "# HAMBAK Android AI v1.2.2 — Opt-in Termux:Boot recovery launcher",
        "# Preserves config.json (token & node ID), bin/ (engine), and models/ (GGUF).",
        "# Does NOT install, delete, or overwrite runtime binaries or models.",
        "set -u",
        f'if [ -z "${{HOME:-}}" ]; then HOME="{home_fallback}"; fi',
        f'if [ -z "${{PREFIX:-}}" ]; then PREFIX="{prefix_esc}"; fi',
        "export HOME PREFIX",
        'export PATH="$PREFIX/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"',
        f'APP_DIR="{app_dir_expr}"',
        'LOG_DIR="$APP_DIR/logs"',
        'BOOT_LOG="$LOG_DIR/boot.log"',
        'BOOT_LOCK="$LOG_DIR/boot.lock"',
        'START_SCRIPT="$APP_DIR/start_hambak_android.sh"',
        'mkdir -p "$LOG_DIR" 2>/dev/null || true',
        'log_boot() { printf "[%s] %s\\n" "$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date)" "$1" >> "$BOOT_LOG" 2>/dev/null || true; }',
        'log_boot "Termux:Boot triggered (app_dir=$APP_DIR)."',
        'if [ ! -f "$START_SCRIPT" ]; then',
        '  log_boot "ERROR: start_hambak_android.sh not found in $APP_DIR; aborting."',
        '  exit 0',
        'fi',
        'if command -v termux-wake-lock >/dev/null 2>&1; then',
        '  termux-wake-lock >/dev/null 2>&1 || true',
        'fi',
        f'DELAY_SEC="${{HAMBAK_BOOT_DELAY_SEC:-{delay}}}"',
        'case "$DELAY_SEC" in *[!0-9]*|"") DELAY_SEC=8 ;; esac',
        'sleep "$DELAY_SEC"',
        'BASH_BIN="$(command -v bash 2>/dev/null || true)"',
        'if [ -z "$BASH_BIN" ] && [ -x "$PREFIX/bin/bash" ]; then BASH_BIN="$PREFIX/bin/bash"; fi',
        'if [ -z "$BASH_BIN" ]; then',
        '  log_boot "ERROR: bash not found; cannot launch start_hambak_android.sh."',
        '  exit 0',
        'fi',
        'cd "$APP_DIR" || { log_boot "ERROR: cannot cd to $APP_DIR"; exit 0; }',
        '# Idempotent launch guard: prevent overlapping boot runs from starting duplicates.',
        'if command -v flock >/dev/null 2>&1; then',
        '  exec 9>"$BOOT_LOCK"',
        '  if ! flock -n 9; then',
        '    log_boot "Another boot launch already holds boot.lock; skipping duplicate start."',
        '    exit 0',
        '  fi',
        'fi',
        '# Check existing supervisor PID before invoking daemon (daemon also enforces supervisor.lock).',
        'if [ -f "$LOG_DIR/supervisor.pid" ]; then',
        '  SUP_PID="$(tr -cd "0-9" < "$LOG_DIR/supervisor.pid" 2>/dev/null || true)"',
        '  if [ -n "$SUP_PID" ] && kill -0 "$SUP_PID" 2>/dev/null; then',
        '    if [ -r "/proc/$SUP_PID/cmdline" ] && tr "\\0" " " < "/proc/$SUP_PID/cmdline" 2>/dev/null | grep -q "hambak_android_node"; then',
        '      log_boot "Supervisor already running (pid=$SUP_PID); skipping duplicate launch."',
        '      exit 0',
        '    fi',
        '  fi',
        'fi',
        '"$BASH_BIN" "$START_SCRIPT" daemon >> "$BOOT_LOG" 2>&1',
        'RC=$?',
        'log_boot "Boot launch finished (exit=$RC)."',
        'exit 0',
        "",
    ]
    _ = base_resolved
    return "\n".join(lines)


def _get_boot_status_payload() -> Dict[str, Any]:
    installed = BOOT_SCRIPT_PATH.is_file()
    boot_dir = BOOT_SCRIPT_PATH.parent.is_dir()
    executable = False
    has_expected_marker = False
    if installed:
        try:
            executable = os.access(BOOT_SCRIPT_PATH, os.X_OK)
            text = BOOT_SCRIPT_PATH.read_text(encoding="utf-8", errors="ignore")
            has_expected_marker = (
                "start_hambak_android.sh" in text
                and "daemon" in text
                and "hambak_android_node" in text
            )
        except Exception:
            pass
    app_info = _detect_termux_boot_app()
    boot_log_path = LOGS_DIR / "boot.log"
    last_boot_line = ""
    if boot_log_path.is_file():
        try:
            tail = _read_log_tail(boot_log_path, 400).strip().splitlines()
            if tail:
                last_boot_line = _redact_secrets(tail[-1])
        except Exception:
            pass
    return {
        "version": VERSION,
        "app_dir": str(BASE_DIR.resolve()),
        "start_script_present": (BASE_DIR / "start_hambak_android.sh").is_file(),
        "config_present": CONFIG_PATH.is_file(),
        "termux_boot_dir": "present" if boot_dir else "not_found",
        "boot_script_path": str(BOOT_SCRIPT_PATH),
        "boot_script_enabled": installed,
        "boot_script_executable": executable,
        "boot_script_valid": bool(installed and has_expected_marker and executable),
        "termux_boot_app": app_info,
        "last_boot_log": last_boot_line or None,
        "boot_recovery_physically_verified": False,
    }


def cmd_boot_status(as_json: bool = False) -> None:
    info = _get_boot_status_payload()
    if as_json:
        print(json.dumps(info, indent=2))
        return
    app = info["termux_boot_app"]
    app_label = str(app.get("status") or "unknown").upper()
    script_state = (
        f"ENABLED ({info['boot_script_path']}, chmod={'OK' if info['boot_script_executable'] else 'NOT_EXECUTABLE'}, valid={'YES' if info['boot_script_valid'] else 'NEEDS_REFRESH'})"
        if info["boot_script_enabled"]
        else "DISABLED"
    )
    print(f"version           : {info['version']}")
    print(f"app_dir           : {info['app_dir']}")
    print(f"start_script      : {'present' if info['start_script_present'] else 'MISSING'}")
    print(f"config_present    : {'present (preserved)' if info['config_present'] else 'not found'}")
    print(f"termux_boot_dir   : {info['termux_boot_dir']}")
    print(f"termux_boot_app   : {app_label} ({app.get('note')})")
    print(f"boot_script       : {script_state}")
    if info["last_boot_log"]:
        print(f"last_boot_log     : {info['last_boot_log']}")
    print("restart_verified  : NO (confirm after an actual Android restart)")
    if not app.get("installed"):
        _print_termux_boot_install_guide()


def cmd_enable_boot(as_json: bool = False) -> None:
    app_info = _detect_termux_boot_app()
    BOOT_SCRIPT_PATH.parent.mkdir(parents=True, exist_ok=True)
    script = _build_boot_script_content(boot_delay_sec=8)
    tmp_path = BOOT_SCRIPT_PATH.parent / f".{BOOT_SCRIPT_PATH.name}.tmp.{os.getpid()}"
    try:
        with open(tmp_path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(script)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp_path, 0o700)
        os.replace(tmp_path, BOOT_SCRIPT_PATH)
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
        except Exception:
            pass
        raise
    _record_lifecycle_event("boot_recovery_enabled", {"termux_boot_app_status": app_info.get("status")})
    payload = _get_boot_status_payload()
    if as_json:
        print(json.dumps(payload, indent=2))
        return
    print(f"[OK] Wrote idempotent Termux:Boot script: {BOOT_SCRIPT_PATH} (chmod 700).")
    print(f"     Target app dir  : {payload['app_dir']}")
    print(f"     Preserved files : config.json (token & node ID), bin/ (engine), models/ (GGUF)")
    print(f"     Termux:Boot app : {str(app_info.get('status') or 'unknown').upper()} — {app_info.get('note')}")
    print("     Note            : Automatic boot recovery is NOT verified until tested after an actual Android restart.")
    if not app_info.get("installed"):
        _print_termux_boot_install_guide()
    else:
        print("     Next step       : Open Termux:Boot once (if not done yet), reboot Android, then inspect ~/hambak-ai/logs/boot.log.")


def cmd_disable_boot(as_json: bool = False) -> None:
    removed = False
    if BOOT_SCRIPT_PATH.exists():
        BOOT_SCRIPT_PATH.unlink(missing_ok=True)
        removed = True
        _record_lifecycle_event("boot_recovery_disabled")
    if as_json:
        print(json.dumps({"removed": removed, "boot_script_path": str(BOOT_SCRIPT_PATH), "boot_script_enabled": False}, indent=2))
        return
    if removed:
        print(f"[OK] Removed Termux:Boot script: {BOOT_SCRIPT_PATH}")
        print("     Running node, config.json, token, node ID, engine & GGUF models were preserved.")
    else:
        print("[OK] Termux:Boot recovery was already disabled.")


def cmd_status(cfg: Dict[str, Any]) -> None:
    sup_pid = _read_pid_file(SUPERVISOR_PID_PATH)
    node_pid = _read_pid_file(NODE_PID_PATH)
    llama_pid = _read_pid_file(LLAMA_PID_PATH)
    sup_alive = bool(sup_pid and _pid_alive(sup_pid) and "hambak_android_node" in _pid_cmdline(sup_pid))
    node_alive = bool(node_pid and _pid_alive(node_pid) and "hambak_android_node" in _pid_cmdline(node_pid))
    llama_alive = bool(llama_pid and _pid_alive(llama_pid) and "llama-server" in _pid_cmdline(llama_pid))
    print(f"version           : {VERSION}")
    print(f"supervisor_running: {'YES (pid ' + str(sup_pid) + ')' if sup_alive else 'NO'}")
    print(f"agent_running     : {'YES (pid ' + str(node_pid) + ')' if node_alive else 'NO'}")
    print(f"llama_running     : {'YES (pid ' + str(llama_pid) + ')' if llama_alive else 'NO'}")
    print(f"boot_recovery     : {'ENABLED' if BOOT_SCRIPT_PATH.is_file() else 'DISABLED'}")
    if node_alive:
        st = _fetch_local_status(cfg, timeout=3.0)
        if isinstance(st, dict):
            print(f"cloud_connected   : {st.get('connected')}")
            print(f"local_ready       : {st.get('local_inference_ready')}")
            print(f"wake_lock_active  : {st.get('wake_lock_active')}")
            print(f"notification_on   : {st.get('foreground_notification_active')}")
            print(f"active_job        : {st.get('active_job_id') or 'none'}{' (' + str(st.get('active_job_tokens')) + ' tok)' if st.get('active_job_id') else ''}")
            print(f"pending_delivery  : {st.get('pending_completions_count', 0)}")
            if st.get("termux_notification_available") is False or st.get("foreground_notification_active") is False:
                tapi = _detect_termux_api_status()
                if not tapi["cli_installed"]:
                    print("termux_api        : CLI MISSING — run 'pkg install -y termux-api' AND install the Termux:API app from the same source as Termux (F-Droid/GitHub).")
                elif tapi["app_status"] != "installed":
                    print(f"termux_api        : CLI present, companion app {str(tapi['app_status']).upper()} — install & open Termux:API app from same source as Termux (F-Droid/GitHub).")
                else:
                    print("termux_api        : CLI and app detected, but notification is off — open Termux:API once and allow Notifications in Android Settings.")
            print(f"auth_ok           : {st.get('credential_auth_ok')}")
            print(f"job_claim_ok      : {st.get('job_claim_auth_ok')}")
            print(f"last_heartbeat_ok : {st.get('last_heartbeat_ok_at') or 'never'}")
            print(f"last_claim_ok     : {st.get('last_claim_ok_at') or 'never'}")
            print(f"phase             : {st.get('runtime_phase')}")
            print(f"active_model      : {st.get('active_model') or 'none'}")
            if st.get("last_auth_error"):
                print(f"auth_error        : {_redact_secrets(str(st.get('last_auth_error')))}")
            if st.get("last_error"):
                print(f"last_error        : {_redact_secrets(str(st.get('last_error')))}")
    elif not sup_alive and (sup_pid or node_pid) and not _stop_flag_present():
        print("last_stop_reason  : Unexpected stop detected (likely Android Force Stop, Low Memory Killer, or OEM battery restriction).")
        print("tip               : Run 'python3 hambak_android_node.py battery-guide' to review battery settings.")
    elif _stop_flag_present():
        print("last_stop_reason  : Clean user stop (stop.flag present).")


def cmd_stop(cfg: Dict[str, Any]) -> None:
    _mark_stop_flag("user_stop")
    # 1. Stop supervisor(s) FIRST so nothing respawns the agent
    seen_sup = set()
    sup_pid = _read_pid_file(SUPERVISOR_PID_PATH)
    if sup_pid and _pid_alive(sup_pid) and "hambak_android_node" in _pid_cmdline(sup_pid):
        seen_sup.add(sup_pid)
        print(f"[STOP] Stopping supervisor (pid={sup_pid})...")
        _terminate_pid(sup_pid, timeout_sec=6.0)
    for pid in _iter_supervisor_pids():
        if pid not in seen_sup and _pid_alive(pid):
            print(f"[STOP] Stopping extra supervisor (pid={pid})...")
            _terminate_pid(pid, timeout_sec=5.0)
    _remove_pid_file(SUPERVISOR_PID_PATH)

    # 2. Stop node agent(s)
    seen = set()
    node_pid = _read_pid_file(NODE_PID_PATH)
    if node_pid and _pid_alive(node_pid) and "hambak_android_node" in _pid_cmdline(node_pid):
        seen.add(node_pid)
        print(f"[STOP] Stopping node agent (pid={node_pid})...")
        _terminate_pid(node_pid, timeout_sec=6.0)
    for pid in _iter_agent_pids():
        if pid not in seen and _pid_alive(pid):
            print(f"[STOP] Stopping extra node agent (pid={pid})...")
            _terminate_pid(pid, timeout_sec=5.0)
    _remove_pid_file(NODE_PID_PATH)

    # 3. Stop llama-server, clear notification & release wake-lock
    cleanup_orphan_llama_server(cfg)
    clear_foreground_notification()
    release_wake_lock(force=True)
    _record_lifecycle_event("user_stop")
    print("[OK] Stopped HAMBAK Android supervisor, agent & llama-server cleanly.")


def cmd_supervise(cfg: Dict[str, Any]) -> None:
    """Single-instance background supervisor that keeps the agent alive independently of Termux UI."""
    _install_safe_stdio()
    STOP_EVENT.clear()
    LOGS_DIR.mkdir(parents=True, exist_ok=True)
    log_path = LOGS_DIR / "node.log"

    lock_fd: Optional[Any] = None
    if fcntl is not None:
        try:
            lock_fd = open(SUPERVISOR_LOCK_PATH, "a+", encoding="utf-8")
            fcntl.flock(lock_fd.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            lock_fd.seek(0)
            lock_fd.truncate()
            lock_fd.write(f"{os.getpid()}\n")
            lock_fd.flush()
        except OSError:
            print("[ERROR] Another HAMBAK supervisor already holds supervisor.lock.")
            sys.exit(1)

    sup_pid = os.getpid()
    _write_pid_file(SUPERVISOR_PID_PATH, sup_pid)
    _clear_stop_flag()
    _record_lifecycle_event("supervisor_start", {"supervisor_pid": sup_pid})

    sup_stop = threading.Event()
    active_child: Dict[str, Optional[subprocess.Popen]] = {"proc": None}

    def _on_sup_signal(signum: int, _frame: Any) -> None:
        if not sup_stop.is_set():
            print(f"[SUPERVISOR] Signal {signum} received — stopping cleanly...")
            _record_lifecycle_event("supervisor_signal", {"signal": signum})
            _mark_stop_flag(f"signal_{signum}")
            sup_stop.set()

    signal.signal(signal.SIGINT, _on_sup_signal)
    signal.signal(signal.SIGTERM, _on_sup_signal)
    if hasattr(signal, "SIGHUP"):
        try:
            signal.signal(signal.SIGHUP, signal.SIG_IGN)
        except Exception:
            pass

    if cfg.get("wake_lock", True):
        acquire_wake_lock(True)
    update_foreground_notification(cfg, "HAMBAK AI Node v1.2.2", "Starting background service…", force=True)

    script_path = str(BASE_DIR / "hambak_android_node.py")
    max_backoff = max(10, min(180, int(cfg.get("max_supervisor_backoff_sec", 60))))
    crash_streak = 0
    env = _build_detached_env()

    try:
        while not sup_stop.is_set() and not _stop_flag_present():
            _rotate_node_log_if_large(log_path)
            if cfg.get("wake_lock", True):
                acquire_wake_lock(True, quiet=True)
            started_ts = time.time()
            # Ensure no duplicate lingering agent before spawning
            existing_agents = _iter_agent_pids()
            if existing_agents:
                for ep in existing_agents:
                    _terminate_pid(ep, timeout_sec=3.0)
            with open(log_path, "ab", buffering=0) as log_fh:
                log_fh.write(f"\n[{_utc_iso()}] [SUPERVISOR] Launching supervised agent (attempt streak={crash_streak})\n".encode("utf-8"))
                proc = subprocess.Popen(
                    [sys.executable, "-u", script_path, "run", "--supervised"],
                    cwd=str(BASE_DIR),
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=log_fh,
                    stderr=log_fh,
                    start_new_session=True,
                    close_fds=True,
                )
            active_child["proc"] = proc
            _record_lifecycle_event("agent_start", {"agent_pid": proc.pid, "crash_streak": crash_streak})

            while not sup_stop.is_set() and not _stop_flag_present():
                rc = proc.poll()
                if rc is not None:
                    active_child["proc"] = None
                    uptime = round(time.time() - started_ts, 1)
                    if uptime >= 60.0:
                        crash_streak = 0
                    else:
                        crash_streak = min(8, crash_streak + 1)
                    _record_lifecycle_event("agent_exit", {"agent_pid": proc.pid, "exit_code": rc, "uptime_sec": uptime})
                    print(f"[SUPERVISOR] Agent pid={proc.pid} exited (code={rc}, uptime={uptime}s).")
                    break
                refresh_wake_lock_if_due(cfg)
                sup_stop.wait(2.0)

            if sup_stop.is_set() or _stop_flag_present():
                break

            # Reload config before restart in case user adjusted wake_lock/notification/token settings
            cfg = load_config()
            delay = min(float(max_backoff), 2.0 * (1.8 ** max(0, crash_streak - 1))) + random.uniform(0.1, 0.8)
            print(f"[SUPERVISOR] Restarting agent in {delay:.1f}s (healthy llama-server stays warm if running)...")
            _record_lifecycle_event("agent_restart_scheduled", {"delay_sec": round(delay, 1), "crash_streak": crash_streak})
            sup_stop.wait(delay)
    finally:
        proc = active_child.get("proc")
        if proc is not None and proc.poll() is None:
            _terminate_pid(proc.pid, timeout_sec=6.0)
        if _stop_flag_present():
            cleanup_orphan_llama_server(cfg)
            clear_foreground_notification()
            release_wake_lock(force=True)
        _remove_pid_file(SUPERVISOR_PID_PATH, sup_pid)
        if lock_fd is not None:
            try:
                if fcntl is not None:
                    fcntl.flock(lock_fd.fileno(), fcntl.LOCK_UN)
                lock_fd.close()
            except Exception:
                pass
        _record_lifecycle_event("supervisor_exit", {"stop_flag": _stop_flag_present()})
        print("[SUPERVISOR] Exited.")


def cmd_daemon(cfg: Dict[str, Any], restart: bool = False) -> None:
    """Launch the persistent supervised background service (immune to Termux minimize/SIGHUP)."""
    LOGS_DIR.mkdir(parents=True, exist_ok=True)
    log_path = LOGS_DIR / "node.log"
    if restart:
        cmd_stop(cfg)
        time.sleep(0.5)
    else:
        existing_sup = _read_pid_file(SUPERVISOR_PID_PATH)
        if existing_sup and _pid_alive(existing_sup) and "hambak_android_node" in _pid_cmdline(existing_sup):
            print(f"[OK] Supervisor already running (pid={existing_sup}). Use 'restart' to restart cleanly.")
            cmd_status(cfg)
            return
        existing_pid = _read_pid_file(NODE_PID_PATH)
        if existing_pid and _pid_alive(existing_pid) and "hambak_android_node" in _pid_cmdline(existing_pid):
            print(f"[OK] Agent already running (pid={existing_pid}). Use 'restart' to upgrade to supervised mode.")
            cmd_status(cfg)
            return

    _clear_stop_flag()
    _rotate_node_log_if_large(log_path)
    env = _build_detached_env()
    if cfg.get("wake_lock", True):
        acquire_wake_lock(True)

    script_path = str(BASE_DIR / "hambak_android_node.py")
    use_supervisor = bool(cfg.get("supervisor_enabled", True))
    launch_mode = "supervise" if use_supervisor else "run"
    start_offset = log_path.stat().st_size if log_path.exists() else 0
    with open(log_path, "ab", buffering=0) as log_fh:
        log_fh.write(f"\n[{_utc_iso()}] === Starting {VERSION} ({launch_mode}) ===\n".encode("utf-8"))
        proc = subprocess.Popen(
            [sys.executable, "-u", script_path, launch_mode],
            cwd=str(BASE_DIR),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=log_fh,
            stderr=log_fh,
            start_new_session=True,
            close_fds=True,
        )

    # Do NOT overwrite node.pid before the agent actually acquires node.lock.
    deadline = time.time() + 26.0
    last_st: Optional[Dict[str, Any]] = None
    while time.time() < deadline:
        rc = proc.poll()
        if rc is not None:
            print(f"[ERROR] {launch_mode} exited prematurely (code={rc}). Recent log:")
            print(_redact_secrets(_read_log_tail(log_path, 2000)))
            sys.exit(1)
        st = _fetch_local_status(cfg, timeout=1.5)
        if isinstance(st, dict):
            last_st = st
            if st.get("job_claim_auth_ok") is False or st.get("credential_auth_ok") is False:
                print(
                    f"[AUTH] Service running persistently ({launch_mode} pid={proc.pid}, "
                    f"local_ready={st.get('local_inference_ready')}) — waiting for valid Studio API key."
                )
                print(f"       Last auth message: {_redact_secrets(str(st.get('last_auth_error') or st.get('last_error') or 'HTTP 401'))}")
                print("       Run 'python3 ~/hambak-ai/hambak_android_node.py set-token' to hot-reload immediately (no restart needed).")
                return
            if st.get("connected") is True and st.get("job_claim_auth_ok") is True:
                print(
                    f"[OK] Persistent HAMBAK Android node ONLINE ({launch_mode} pid={proc.pid}, "
                    f"supervised={use_supervisor}, wake_lock={st.get('wake_lock_active')}, "
                    f"heartbeat=OK, job_claim=OK, runtime={'running' if st.get('llama_running') else 'starting'}, "
                    f"model={st.get('active_model') or 'none'}, log={log_path})."
                )
                return
        time.sleep(1.0)

    if proc.poll() is not None:
        print(f"[ERROR] {launch_mode} exited during startup (code={proc.returncode}). Recent log:")
        print(_redact_secrets(_read_log_tail(log_path, 2000)))
        sys.exit(1)

    if isinstance(last_st, dict):
        print(
            f"[OK] Service running persistently ({launch_mode} pid={proc.pid}, connected={last_st.get('connected')}, "
            f"local_ready={last_st.get('local_inference_ready')}, auth_ok={last_st.get('credential_auth_ok')}, "
            f"job_claim_ok={last_st.get('job_claim_auth_ok')}, phase={last_st.get('runtime_phase')}, log={log_path})."
        )
    else:
        print(f"[OK] Service running persistently ({launch_mode} pid={proc.pid}, still initializing, log={log_path}).")
        try:
            with open(log_path, "rb") as fh:
                fh.seek(start_offset)
                snippet = fh.read(1500).decode("utf-8", errors="ignore").strip()
                if snippet:
                    print(_redact_secrets(snippet))
        except Exception:
            pass


class _ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def cmd_run(cfg: Dict[str, Any], supervised: bool = False) -> None:
    _install_safe_stdio()
    STOP_EVENT.clear()
    HB_WAKE_EVENT.clear()
    WORKER_WAKE_EVENT.clear()
    STATE.supervised = supervised
    STATE.supervisor_active = supervised
    STATE.agent_started_ts = time.time()
    STATE.verified_models = load_verified_models()
    try:
        if CONFIG_PATH.exists():
            STATE.config_sig = _config_file_sig(CONFIG_PATH)
            STATE.config_mtime = float(CONFIG_PATH.stat().st_mtime)
    except Exception:
        pass
    models_dir = Path(cfg["models_dir"])
    STATE.hardware = probe_hardware(models_dir, cfg)
    STATE.models_found = _scan_models_cached(models_dir, STATE.hardware, force=True)
    compat = STATE.hardware.get("compatibility") or {}
    if not compat.get("can_install", True):
        print("[UNSUPPORTED] Device does not meet minimum requirements:")
        for blk in compat.get("blockers") or []:
            print(f"  - {blk}")
        sys.exit(2)

    if fcntl is not None:
        try:
            LOGS_DIR.mkdir(parents=True, exist_ok=True)
            lock_fd = open(NODE_LOCK_PATH, "a+", encoding="utf-8")
            fcntl.flock(lock_fd.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            lock_fd.seek(0)
            lock_fd.truncate()
            lock_fd.write(f"{os.getpid()}\n")
            lock_fd.flush()
            STATE.instance_lock_fd = lock_fd
        except OSError:
            print(
                "[ERROR] Another HAMBAK Android agent instance holds node.lock. "
                "Stop the existing instance first: python3 ~/hambak-ai/hambak_android_node.py stop"
            )
            sys.exit(1)

    chosen = select_startup_model(cfg, models_dir, STATE.hardware)
    if not chosen and any(m.get("standalone_llm") for m in STATE.models_found):
        print("[WARN] Local .gguf model(s) exist, but exceed safe free physical RAM. Starting in standby — close apps or load a smaller model from Studio.")

    status_port = int(cfg.get("status_port", 8090))
    httpd = None
    last_bind_exc: Optional[Exception] = None
    for attempt in range(5):
        try:
            httpd = _ReusableThreadingHTTPServer(("127.0.0.1", status_port), make_handler(cfg))
            break
        except OSError as exc:
            last_bind_exc = exc
            time.sleep(0.5)
    if httpd is None:
        print(
            f"[ERROR] Cannot bind local status port 127.0.0.1:{status_port} ({last_bind_exc}). "
            "Another HAMBAK Android agent instance may already be running — stop it before restarting."
        )
        sys.exit(1)

    my_pid = os.getpid()
    _write_pid_file(NODE_PID_PATH, my_pid)
    if not supervised:
        _clear_stop_flag()

    def _atexit_cleanup() -> None:
        # Under supervisor, keep a healthy llama-server alive on unexpected exit so restart re-adopts it!
        if not STATE.supervised or _stop_flag_present() or STATE.user_stopped:
            stop_llama_server()

    atexit.register(_atexit_cleanup)

    def _request_stop(signum: int, _frame: Any) -> None:
        if not STOP_EVENT.is_set():
            STATE.last_signal_received = signum
            _record_lifecycle_event("agent_signal", {"signal": signum, "stop_flag": _stop_flag_present()})
            print(f"\n[ANDROID] Signal {signum} received — shutting down cleanly...")
            STOP_EVENT.set()
            _wake_all_loops()

    signal.signal(signal.SIGINT, _request_stop)
    signal.signal(signal.SIGTERM, _request_stop)
    if hasattr(signal, "SIGHUP"):
        try:
            signal.signal(signal.SIGHUP, signal.SIG_IGN)
        except Exception:
            pass
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    if cfg.get("wake_lock", True):
        acquire_wake_lock(True)
    if not shutil.which("termux-notification") and (Path("/system/build.prop").exists() or os.environ.get("TERMUX_VERSION")):
        print("[WARN] Termux:API ('termux-notification') not found — install Termux:API for an ongoing foreground notification on Android 12+.")

    STATE.pending_completions_count = len(_load_pending_completions())
    print(
        f"[ANDROID] Starting {VERSION} (pid={my_pid}, supervised={supervised}, status_port={status_port}, "
        f"token_configured={'yes' if str(cfg.get('node_token') or '').strip() else 'no'}, "
        f"pending_completions={STATE.pending_completions_count})"
    )
    # Start network-independent keepalive & heartbeat threads BEFORE model load.
    threading.Thread(target=keepalive_loop, args=(cfg,), daemon=True).start()
    threading.Thread(target=heartbeat_loop, args=(cfg,), daemon=True).start()

    exe = find_llama_server(cfg)
    if exe:
        ver = verify_llama_binary(exe, cfg)
        STATE.llama_version = ver.get("version_output")
        STATE.backend_diag_cache = ver
        STATE.backend_diag_ts = time.time()

    # Try adopting a healthy already-running llama-server before restarting/reloading the GGUF.
    adopted = False
    if cfg.get("auto_start_llama", True):
        adopted = adopt_existing_llama_server(cfg)
        if not adopted and chosen:
            cleanup_orphan_llama_server(cfg)
            ok = start_llama_server(cfg, chosen)
            if ok:
                try:
                    send_heartbeat_now(cfg)
                except Exception:
                    pass
        elif adopted:
            try:
                send_heartbeat_now(cfg)
            except Exception:
                pass
    elif not chosen:
        print(f"[INFO] Starting in standby (no auto-loaded .gguf in {models_dir}).")

    print(f"[ANDROID] Local chat & status ready at http://127.0.0.1:{status_port}")
    try:
        worker_loop(cfg)
    finally:
        STOP_EVENT.set()
        _wake_all_loops()
        try:
            httpd.shutdown()
            httpd.server_close()
        except Exception:
            pass
        if not STATE.supervised or _stop_flag_present() or STATE.user_stopped:
            stop_llama_server()
            clear_foreground_notification()
            release_wake_lock()
        _remove_pid_file(NODE_PID_PATH, my_pid)
        if STATE.instance_lock_fd is not None:
            try:
                if fcntl is not None:
                    fcntl.flock(STATE.instance_lock_fd.fileno(), fcntl.LOCK_UN)
                STATE.instance_lock_fd.close()
            except Exception:
                pass
            STATE.instance_lock_fd = None
        print("[ANDROID] Exited cleanly.")


def cmd_set_token(cfg: Dict[str, Any]) -> None:
    token = getpass.getpass("Paste new HAMBAK Studio node token (input hidden): ").strip()
    ok, reason = _validate_node_token(token)
    if not ok:
        print(f"[ERROR] Token rejected: {reason}. Copy the full key shown after clicking 'New Key' (never the shortened prefix).")
        sys.exit(1)
    merged: Dict[str, Any] = {}
    if CONFIG_PATH.exists():
        try:
            existing = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(existing, dict):
                merged.update(existing)
        except Exception:
            merged.update(cfg)
    else:
        merged.update(cfg)
    merged["node_token"] = token
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".config.", suffix=".tmp", dir=str(CONFIG_PATH.parent))
    tmp_path = Path(tmp_name)
    try:
        try:
            os.chmod(tmp_path, 0o600)
        except Exception:
            pass
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(merged, indent=2) + "\n")
            fh.flush()
            try:
                os.fsync(fh.fileno())
            except Exception:
                pass
        os.replace(tmp_path, CONFIG_PATH)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    enforce_private_file_mode(CONFIG_PATH)
    _record_lifecycle_event("auth_token_saved")
    print(f"[OK] Saved rotated token ({token[:12]}…) atomically to {CONFIG_PATH} (chmod 600).")
    # Trigger immediate hot-reload on any running agent without restarting llama-server
    status_port = int(cfg.get("status_port", 8090))
    try:
        req = urllib.request.Request(
            f"http://127.0.0.1:{status_port}/api/local/auth/reload",
            data=b"{}",
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=2.0) as resp:
            if resp.status == 200:
                print("[OK] Triggered immediate token hot-reload on running agent (local model untouched).")
    except Exception:
        pass


def main() -> None:
    cfg = load_config()
    STATE.verified_models = load_verified_models()
    STATE.sha256_models = load_sha256_models()
    args = sys.argv[1:]
    cmd = args[0].lower() if args else "run"
    as_json = "--json" in args
    if cmd == "probe":
        hw = probe_hardware(Path(cfg["models_dir"]), cfg)
        print(json.dumps(hw, indent=2)) if as_json else print_probe_report(hw, cfg)
    elif cmd in ("check", "compat", "compatibility"):
        hw = probe_hardware(Path(cfg["models_dir"]), cfg)
        print(json.dumps(hw, indent=2)) if as_json else print_probe_report(hw, cfg)
        if not (hw.get("compatibility") or {}).get("can_install", True):
            sys.exit(2)
    elif cmd == "runtime-info":
        exe = find_llama_server(cfg)
        info = verify_llama_binary(exe, cfg, skip_exec="--layout-only" in args)
        print(json.dumps(info, indent=2))
    elif cmd == "verify-runtime":
        cmd_verify_runtime(cfg, as_json=as_json, skip_exec="--layout-only" in args)
    elif cmd == "install-runtime":
        cmd_install_runtime(cfg, force="--force" in args)
    elif cmd == "set-token":
        cmd_set_token(cfg)
    elif cmd == "models":
        cmd_models(cfg, as_json=as_json)
    elif cmd == "download":
        if len(args) < 2:
            print("Usage: python3 hambak_android_node.py download <model_number_or_id>")
            sys.exit(1)
        cmd_download(cfg, args[1])
    elif cmd == "diag":
        cmd_diag(cfg, as_json=as_json)
    elif cmd == "test-local":
        m_arg = None
        if "--model" in args:
            i = args.index("--model")
            if i + 1 < len(args):
                m_arg = args[i + 1]
        cmd_test_local(cfg, m_arg)
    elif cmd == "uninstall":
        cmd_uninstall(purge_models="--purge-models" in args)
    elif cmd == "status":
        cmd_status(cfg)
    elif cmd == "stop":
        cmd_stop(cfg)
    elif cmd in ("daemon", "start-bg", "bg"):
        cmd_daemon(cfg, restart=False)
    elif cmd == "restart":
        cmd_daemon(cfg, restart=True)
    elif cmd == "supervise":
        cmd_supervise(cfg)
    elif cmd == "battery-guide":
        cmd_battery_guide()
    elif cmd in ("enable-boot", "enable_boot", "--enable-boot"):
        cmd_enable_boot(as_json=as_json)
    elif cmd in ("disable-boot", "disable_boot", "--disable-boot"):
        cmd_disable_boot(as_json=as_json)
    elif cmd in ("boot-status", "boot_status", "--boot-status"):
        cmd_boot_status(as_json=as_json)
    elif cmd in ("run", "start"):
        cmd_run(cfg, supervised="--supervised" in args)
    else:
        print(__doc__)
        sys.exit(1)


if __name__ == "__main__":
    main()
