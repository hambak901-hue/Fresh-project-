#!/usr/bin/env python3
"""
HAMBAK Universal Android Private AI Node — v1.2.0
Device-independent ARM64 runtime. Zero external pip dependencies (Python 3.9+ stdlib only).

Modes:
  python3 hambak_android_node.py probe [--json]            Full hardware, ISA, thermal & RAM report
  python3 hambak_android_node.py check [--json]            Pre-install compatibility report (exit 2 if unsupported)
  python3 hambak_android_node.py runtime-info [--json]     Check executable, ELF arch, libs & --version
  python3 hambak_android_node.py install-runtime [--force] Select, download & SHA-256 verify runtime binary
  python3 hambak_android_node.py models [--json]           List local + library GGUFs with fit & lifecycle states
  python3 hambak_android_node.py download <id|index>       Resumable HTTP Range download + SHA-256 verify GGUF
  python3 hambak_android_node.py diag [--json]             Zero-secret diagnostic bundle
  python3 hambak_android_node.py test-local [--model F]    Run real GGUF load + token generation check
  python3 hambak_android_node.py uninstall [--purge-models] Cleanly remove runtime files (keeps models by default)
  python3 hambak_android_node.py run                       Start local llama-server + offline UI + Studio sync
"""

from __future__ import annotations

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

VERSION = "hambak-android-node-1.2.0"
KIT_VERSION = "1.2.0"
BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = BASE_DIR / "config.json"
DEFAULT_MODELS_DIR = BASE_DIR / "models"
LOGS_DIR = BASE_DIR / "logs"
HISTORY_PATH = BASE_DIR / "local_chat_history.json"
VERIFIED_MODELS_PATH = BASE_DIR / "inference_verified_models.json"
LOCAL_MANIFEST_PATH = BASE_DIR / "runtime_manifest.json"
BACKUP_BIN_DIR = BASE_DIR / "bin.bak"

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
    "poll_interval_sec": 1.8,
    "max_tokens_default": 0,
    "auto_start_llama": True,
    "wake_lock": True,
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


STATE = NodeState()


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


def detect_thermal_and_battery() -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "battery_pct": None,
        "charging": None,
        "thermal_c": None,
        "thermal_status": "unknown",
    }
    if shutil.which("termux-battery-status"):
        raw = _run_cmd(["termux-battery-status"], timeout=3.0)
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


def probe_hardware(models_dir: Path, cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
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
    power = detect_thermal_and_battery()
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


def evaluate_model_fit(
    size_bytes: int,
    ram_total_gb: Optional[float],
    ram_free_gb: Optional[float],
    ctx: int,
    is_mmproj: bool,
    quant: Optional[str] = None,
) -> Dict[str, Any]:
    if is_mmproj:
        return {"label": "MMPROJ (projector)", "compatible": False, "estimated_ram_mb": 0, "kv_cache_mb": 0}
    kv_mb = estimate_kv_cache_mb(ctx, size_bytes, quant)
    weights_mb = size_bytes / (1024**2)
    est_total_mb = int(weights_mb * 1.12 + kv_mb)
    if ram_total_gb is None:
        return {"label": "CHECK RAM", "compatible": True, "estimated_ram_mb": est_total_mb, "kv_cache_mb": kv_mb}
    tier = compute_recommended_tier(ram_total_gb)
    max_safe_mb = float(tier["max_safe_gguf_gb"]) * 1024.0
    if max_safe_mb <= 0 or weights_mb > max_safe_mb * 1.25:
        label = "TOO LARGE (avoid)"
        compatible = False
    elif weights_mb <= max_safe_mb * 0.72 and (ram_free_gb is None or ram_free_gb * 1024 >= est_total_mb * 0.85):
        label = "FIT (recommended)"
        compatible = True
    elif weights_mb <= max_safe_mb:
        label = "TIGHT (close apps)"
        compatible = True
    else:
        label = "TOO LARGE (avoid)"
        compatible = False
    return {"label": label, "compatible": compatible, "estimated_ram_mb": est_total_mb, "kv_cache_mb": kv_mb}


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
                    "general.type", "clip.projector_type", "clip.has_vision_encoder",
                ) or key.endswith(".context_length"):
                    kv[key] = val
            arch = str(kv.get("general.architecture") or "").lower()
            info["architecture"] = arch or None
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

    # Evaluate lifecycle state honestly
    ram_total = hw.get("ram_total_gb") if hw else None
    ram_free = hw.get("ram_free_gb") if hw else None
    ctx = int(hw.get("recommended_context") or 1024) if hw else 1024
    fit = evaluate_model_fit(size_bytes, ram_total, ram_free, ctx, bool(info["is_mmproj"]), info.get("quantization"))
    info["fit"] = fit
    if not info["standalone_llm"] or not fit["compatible"]:
        info["lifecycle_state"] = "unsupported"
    elif STATE.active_model == path.name and STATE.llama_running:
        info["lifecycle_state"] = "currently_loaded"
    elif path.name in STATE.verified_models:
        info["lifecycle_state"] = "inference_verified"
    else:
        info["lifecycle_state"] = "ready_to_load"
    return info


def scan_models(models_dir: Path, hw: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    models_dir.mkdir(parents=True, exist_ok=True)
    return [inspect_gguf(p, hw=hw) for p in sorted(models_dir.glob("*.gguf"))]


def find_llama_server(cfg: Dict[str, Any]) -> Optional[Path]:
    explicit = str(cfg.get("llama_server_path") or "").strip()
    if explicit and Path(explicit).is_file():
        return Path(explicit)
    home = Path.home()
    candidates = (
        BASE_DIR / "bin" / "llama-server",
        BASE_DIR / "llama-server",
        home / "hambak-ai" / "bin" / "llama-server",
        # Verified TECNO KM6 Termux build path (non-destructive auto-discovery)
        home / "hambak-build" / "build-android" / "bin" / "llama-server",
        home / "llama.cpp" / "build-android" / "bin" / "llama-server",
        home / "llama.cpp" / "build" / "bin" / "llama-server",
    )
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    w = shutil.which("llama-server")
    return Path(w) if w else None


def build_llama_env(exe: Path, cfg: Dict[str, Any]) -> Dict[str, str]:
    env = dict(os.environ)
    lib_dirs: List[str] = []
    for cand in (
        exe.parent,
        exe.parent.parent / "lib",
        BASE_DIR / "lib",
        Path.home() / "hambak-ai" / "lib",
    ):
        if cand.is_dir():
            lib_dirs.append(str(cand))
    for extra in (cfg.get("extra_lib_dirs") or []):
        ep = Path(str(extra))
        if ep.is_dir():
            lib_dirs.append(str(ep))
    existing = env.get("LD_LIBRARY_PATH", "")
    if existing:
        lib_dirs.extend(p for p in existing.split(":") if p)
    dedup: List[str] = []
    for p in lib_dirs:
        if p not in dedup:
            dedup.append(p)
    if dedup:
        env["LD_LIBRARY_PATH"] = ":".join(dedup)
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


def verify_llama_binary(exe: Optional[Path], cfg: Dict[str, Any]) -> Dict[str, Any]:
    if not exe or not exe.is_file():
        return {"found": False, "executable": False, "version_ok": False, "error": "llama-server not found"}
    info: Dict[str, Any] = {
        "found": True,
        "path": str(exe),
        "size_mb": round(exe.stat().st_size / (1024**2), 2),
        "executable": os.access(exe, os.X_OK),
        "elf_arch": inspect_elf_arch(exe),
        "needed_libs": [],
        "version_output": None,
        "version_ok": False,
        "error": None,
    }
    if not info["executable"] and os.name == "posix":
        try:
            os.chmod(exe, 0o755)
            info["executable"] = os.access(exe, os.X_OK)
        except Exception:
            pass
    if shutil.which("readelf"):
        raw = _run_cmd(["readelf", "-d", str(exe)], timeout=4.0)
        info["needed_libs"] = re.findall(r"\[([^\]]+\.so[^\]]*)\]", raw)[:40]
    env = build_llama_env(exe, cfg)
    try:
        proc = subprocess.run([str(exe), "--version"], env=env, capture_output=True, text=True, timeout=8)
        out = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
        info["version_output"] = out[:400]
        info["version_ok"] = proc.returncode == 0
        if proc.returncode != 0:
            info["error"] = f"Exit {proc.returncode}: {out[:240]}"
    except Exception as exc:
        info["error"] = str(exc)
    return info


def acquire_wake_lock(enabled: bool) -> None:
    if not enabled or not shutil.which("termux-wake-lock"):
        return
    try:
        subprocess.run(["termux-wake-lock"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
        STATE.wake_lock_active = True
        print("[POWER] Acquired termux-wake-lock.")
    except Exception:
        STATE.wake_lock_active = False


def release_wake_lock() -> None:
    if not STATE.wake_lock_active or not shutil.which("termux-wake-unlock"):
        return
    try:
        subprocess.run(["termux-wake-unlock"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
    except Exception:
        pass
    STATE.wake_lock_active = False


def resolve_effective_tuning(cfg: Dict[str, Any], hw: Dict[str, Any]) -> Tuple[int, int, int]:
    cfg_threads = int(cfg.get("cpu_threads") or 0)
    threads = cfg_threads if cfg_threads > 0 else int(hw.get("recommended_threads") or 2)
    threads = max(1, min(16, threads))
    # Thermal throttle protection: drop to 2 threads when warm
    tc = hw.get("thermal_c")
    if isinstance(tc, (int, float)) and tc >= float(cfg.get("thermal_throttle_c", 42.0)):
        threads = max(1, min(threads, 2))

    cfg_ctx = int(cfg.get("context_size") or 0)
    ctx = cfg_ctx if cfg_ctx > 0 else int(hw.get("recommended_context") or 1024)
    ctx = max(512, min(16384, ctx))

    cfg_max_tok = int(cfg.get("max_tokens_default") or 0)
    max_tok = cfg_max_tok if cfg_max_tok > 0 else int(hw.get("recommended_max_tokens") or 256)
    max_tok = max(64, min(2048, max_tok))
    return threads, ctx, max_tok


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


def _read_log_tail(log_path: Path, max_chars: int = 800) -> str:
    try:
        if log_path.exists():
            data = log_path.read_text(encoding="utf-8", errors="ignore")
            return data[-max_chars:].strip()
    except Exception:
        pass
    return ""


def start_llama_server(cfg: Dict[str, Any], model_path: Path) -> bool:
    exe = find_llama_server(cfg)
    if not exe:
        STATE.last_error = "llama-server not found. Run install_android_termux.sh or set llama_server_path."
        print(f"[ERROR] {STATE.last_error}")
        return False
    stop_llama_server()
    LOGS_DIR.mkdir(parents=True, exist_ok=True)
    log_path = LOGS_DIR / "llama-server.log"
    hw = STATE.hardware or probe_hardware(Path(cfg["models_dir"]), cfg)
    threads, ctx, _ = resolve_effective_tuning(cfg, hw)
    env = build_llama_env(exe, cfg)
    cmd = [
        str(exe),
        "-m", str(model_path),
        "--host", str(cfg["llama_host"]),
        "--port", str(cfg["llama_port"]),
        "-c", str(ctx),
        "-t", str(threads),
        "--parallel", "1",
    ]
    print(f"[LLAMA] Starting ({threads} threads, ctx {ctx}): {exe.name} -m {model_path.name}")
    try:
        log_fh = open(log_path, "ab")
        log_fh.write(f"\n=== [{time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}] {' '.join(cmd)} ===\n".encode("utf-8"))
        log_fh.flush()
        proc = subprocess.Popen(cmd, env=env, stdout=log_fh, stderr=subprocess.STDOUT)
        log_fh.close()
        STATE.llama_proc = proc
        STATE.llama_exe = str(exe)
        STATE.active_model = model_path.name
        STATE.active_model_path = str(model_path)
        STATE.active_threads = threads
        STATE.active_context = ctx
        health_url = f"http://{cfg['llama_host']}:{cfg['llama_port']}/health"
        deadline = time.time() + 90
        while time.time() < deadline:
            if proc.poll() is not None:
                tail = _read_log_tail(log_path, 600)
                STATE.last_error = f"llama-server exited early (code {proc.returncode}): {tail}"
                STATE.llama_running = False
                return False
            try:
                with urllib.request.urlopen(health_url, timeout=2) as resp:
                    if resp.status == 200:
                        STATE.llama_running = True
                        STATE.last_error = None
                        print(f"[LLAMA] Ready on {health_url} ({model_path.name})")
                        return True
            except Exception:
                time.sleep(1.0)
        tail = _read_log_tail(log_path, 600)
        STATE.last_error = f"Timed out waiting for llama-server /health. Log tail: {tail}"
        stop_llama_server()
        return False
    except Exception as exc:
        STATE.last_error = f"Failed to start llama-server: {exc}"
        STATE.llama_running = False
        return False


def stop_llama_server() -> None:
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
    STATE.llama_proc = None
    STATE.llama_running = False


def api_request(cfg: Dict[str, Any], method: str, path: str, payload: Optional[Dict[str, Any]] = None, timeout: int = 20) -> Optional[Dict[str, Any]]:
    base = str(cfg["server_url"]).rstrip("/")
    token = str(cfg["node_token"]).strip()
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"User-Agent": VERSION}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{base}{path}", data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")[:300]
        STATE.last_error = f"HTTP {exc.code} on {path}: {body}"
        if exc.code == 401:
            STATE.connected = False
        return None
    except Exception as exc:
        STATE.last_error = f"Connection error on {path}: {exc}"
        STATE.connected = False
        return None


def api_post(cfg: Dict[str, Any], path: str, payload: Dict[str, Any], timeout: int = 20) -> Optional[Dict[str, Any]]:
    return api_request(cfg, "POST", path, payload, timeout=timeout)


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
    try:
        try:
            resp_ctx = urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as exc:
            if exc.code == 416 and existing > 0:
                tmp.unlink(missing_ok=True)
                return download_with_resume(url, dest, headers, expected_bytes, expected_sha256, timeout)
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
    headers = {"User-Agent": VERSION}
    if cfg.get("node_token"):
        headers["Authorization"] = f"Bearer {cfg['node_token']}"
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

    # Backup current bin/ for rollback
    bin_dir = BASE_DIR / "bin"
    lib_dir = BASE_DIR / "lib"
    if bin_dir.exists():
        if BACKUP_BIN_DIR.exists():
            shutil.rmtree(BACKUP_BIN_DIR, ignore_errors=True)
        shutil.copytree(bin_dir, BACKUP_BIN_DIR)
    bin_dir.mkdir(parents=True, exist_ok=True)
    lib_dir.mkdir(parents=True, exist_ok=True)

    # Safe tar extraction supporting both bin/* and nested upstream archives (e.g. llama-b13870/*)
    keep_names = {
        "llama-server", "LICENSE",
        "libllama-server-impl.so", "libllama-common.so", "libmtmd.so",
        "libllama.so", "libggml.so", "libggml-base.so",
    }
    with tarfile.open(dest_arc, "r:gz") as tf:
        for member in tf.getmembers():
            if not member.isfile():
                continue
            parts = Path(member.name).parts
            if ".." in parts:
                print(f"[ERROR] Refused unsafe archive path: {member.name}")
                sys.exit(1)
            leaf = parts[-1]
            if leaf in keep_names or (leaf.startswith("libggml-cpu-android_") and leaf.endswith(".so")):
                out_path = (bin_dir / leaf).resolve()
                if not str(out_path).startswith(str(bin_dir.resolve()) + os.sep):
                    print(f"[ERROR] Refused unsafe target path: {leaf}")
                    sys.exit(1)
                src_fh = tf.extractfile(member)
                if src_fh is None:
                    continue
                with src_fh, open(out_path, "wb") as dst_fh:
                    shutil.copyfileobj(src_fh, dst_fh)
                out_path.chmod(0o644 if leaf == "LICENSE" else 0o755)
    dest_arc.unlink(missing_ok=True)

    exe = bin_dir / "llama-server"
    ver = verify_llama_binary(exe, cfg)
    if not ver.get("version_ok"):
        print(f"[ERROR] Installed runtime failed self-test: {ver.get('error')}")
        if BACKUP_BIN_DIR.exists():
            shutil.rmtree(bin_dir, ignore_errors=True)
            BACKUP_BIN_DIR.rename(bin_dir)
            print("[ROLLBACK] Restored previous runtime binary.")
        sys.exit(1)
    print(f"[OK] Installed {art['id']} ({ver.get('size_mb')} MB) and passed --version self-test.")


def execute_job(cfg: Dict[str, Any], job: Dict[str, Any]) -> None:
    job_id = str(job["id"])
    messages = job.get("messages") or []
    options = job.get("options") or {}
    models_dir = Path(cfg["models_dir"])
    hw = STATE.hardware or probe_hardware(models_dir, cfg)

    # Thermal/battery safety guard
    pause_reason = check_runtime_safety_pause(cfg, hw)
    if pause_reason:
        api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": pause_reason}, timeout=15)
        return

    # Strict per-job model verification (NEVER silently run the wrong model!)
    STATE.models_found = scan_models(models_dir, hw=hw)
    target_path = resolve_local_model_for_job(job, STATE.models_found)
    requested_label = str(job.get("model_name") or job.get("model_id") or "")
    if requested_label and requested_label.lower() not in ("private local gguf", "local-default"):
        if target_path is None:
            err = f"Requested model '{requested_label}' is not installed locally on this device."
            api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": err}, timeout=15)
            return
        if STATE.active_model != target_path.name:
            if not cfg.get("auto_switch_model", True):
                err = f"Active model is '{STATE.active_model}', but job requested '{target_path.name}' (auto_switch_model disabled)."
                api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": err}, timeout=15)
                return
            if not start_llama_server(cfg, target_path):
                api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": STATE.last_error or "Model switch failed."}, timeout=15)
                return

    _, _, default_max_tok = resolve_effective_tuning(cfg, hw)
    max_tokens = int(options.get("max_tokens") or default_max_tok)
    temperature = float(options.get("temperature") or 0.35)
    url = f"http://{cfg['llama_host']}:{cfg['llama_port']}/v1/chat/completions"

    with STATE.lock:
        STATE.active_requests += 1

    started = time.time()
    collected = ""
    comp_tokens = 0
    cancelled = False
    try:
        req = urllib.request.Request(
            url,
            data=json.dumps({
                "model": STATE.active_model or "android-local-gguf",
                "messages": messages,
                "max_tokens": max(32, min(2048, max_tokens)),
                "temperature": max(0.0, min(1.5, temperature)),
                "stream": True,
            }).encode("utf-8"),
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        buffer = ""
        last_flush = time.time()
        with urllib.request.urlopen(req, timeout=240) as resp:
            for raw_line in resp:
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
                buffer += delta
                comp_tokens += 1
                now = time.time()
                if len(buffer) >= 40 or (now - last_flush) >= 0.45:
                    elapsed = max(0.05, now - started)
                    res = api_post(cfg, f"/api/node/v1/jobs/{job_id}/chunk", {
                        "delta": buffer,
                        "tokens_per_sec": round(comp_tokens / elapsed, 2),
                        "completion_tokens": comp_tokens,
                    }, timeout=15)
                    buffer = ""
                    last_flush = now
                    if res and res.get("cancel_requested"):
                        cancelled = True
                        break
        if buffer and not cancelled:
            elapsed = max(0.05, time.time() - started)
            api_post(cfg, f"/api/node/v1/jobs/{job_id}/chunk", {
                "delta": buffer,
                "tokens_per_sec": round(comp_tokens / elapsed, 2),
                "completion_tokens": comp_tokens,
            }, timeout=15)

        latency_ms = int((time.time() - started) * 1000)
        tps = round(comp_tokens / max(0.05, latency_ms / 1000.0), 2)
        STATE.last_tok_per_sec = tps
        if not cancelled and comp_tokens > 0 and STATE.active_model:
            mark_model_inference_verified(STATE.active_model, tps, latency_ms)
        prompt_est = max(1, sum(len(str(m.get("content", ""))) for m in messages) // 4)
        api_post(cfg, f"/api/node/v1/jobs/{job_id}/complete", {
            "content": collected,
            "model_name": STATE.active_model or "android-local-gguf",
            "prompt_tokens": prompt_est,
            "completion_tokens": comp_tokens,
            "total_tokens": prompt_est + comp_tokens,
            "tokens_per_sec": tps,
            "latency_ms": latency_ms,
            "cancelled": cancelled,
        }, timeout=20)
        with STATE.lock:
            STATE.completed_requests += 1
        print(f"[JOB] {job_id} {'cancelled' if cancelled else 'completed'} ({comp_tokens} tok, {tps} tok/s, {latency_ms} ms)")
    except Exception as exc:
        err_msg = str(exc)
        STATE.last_error = err_msg
        with STATE.lock:
            STATE.failed_requests += 1
        api_post(cfg, f"/api/node/v1/jobs/{job_id}/fail", {"error": err_msg}, timeout=15)
        print(f"[JOB] {job_id} failed: {err_msg}")
    finally:
        with STATE.lock:
            STATE.active_requests = max(0, STATE.active_requests - 1)


def heartbeat_loop(cfg: Dict[str, Any]) -> None:
    interval = max(8, int(cfg.get("heartbeat_interval_sec", 12)))
    models_dir = Path(cfg["models_dir"])
    last_scan = 0.0
    while True:
        now = time.time()
        STATE.hardware = probe_hardware(models_dir, cfg)
        STATE.paused_reason = check_runtime_safety_pause(cfg, STATE.hardware)
        if (now - last_scan) >= 30.0 or not STATE.models_found:
            try:
                STATE.models_found = scan_models(models_dir, hw=STATE.hardware)
                last_scan = now
            except Exception:
                pass
        if not cfg.get("node_token"):
            time.sleep(interval)
            continue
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
                "inference_verified": m.get("filename") in STATE.verified_models,
            }
            for m in STATE.models_found[:50]
        ]
        accepts_tasks = (
            bool(cfg.get("accepts_tasks", True))
            and STATE.llama_running
            and bool(STATE.active_model)
            and STATE.paused_reason is None
        )
        payload: Dict[str, Any] = {
            "runtime_version": VERSION,
            "device_class": "android_local",
            "is_always_on": False,
            "accepts_tasks": accepts_tasks,
            "max_concurrent": 1,
            "os_platform": STATE.hardware.get("os_platform"),
            "storage_total_gb": STATE.hardware.get("storage_total_gb"),
            "cpu_load_pct": STATE.hardware.get("cpu_load_pct"),
            "hardware": STATE.hardware,
            "loaded_models": loaded,
            "local_models": local_models,
            "active_requests": STATE.active_requests,
        }
        res = api_post(cfg, "/api/node/v1/heartbeat", payload, timeout=15)
        if res and res.get("success"):
            STATE.connected = True
            STATE.last_heartbeat = time.strftime("%Y-%m-%d %H:%M:%S")
        else:
            STATE.connected = False
        time.sleep(interval)


def worker_loop(cfg: Dict[str, Any]) -> None:
    poll_sec = max(1.0, float(cfg.get("poll_interval_sec", 1.8)))
    max_restarts = max(0, int(cfg.get("max_restart_attempts", 3)))
    while True:
        # Crash recovery if llama-server died unexpectedly
        if STATE.active_model_path and STATE.llama_proc is not None and STATE.llama_proc.poll() is not None:
            STATE.llama_running = False
            if STATE.restart_count < max_restarts and STATE.paused_reason is None:
                STATE.restart_count += 1
                backoff = min(30, 2 ** STATE.restart_count)
                print(f"[RECOVERY] llama-server exited; restart {STATE.restart_count}/{max_restarts} in {backoff}s...")
                time.sleep(backoff)
                if start_llama_server(cfg, Path(STATE.active_model_path)):
                    STATE.restart_count = 0
        if not STATE.llama_running or not cfg.get("node_token") or STATE.paused_reason is not None:
            time.sleep(2.5)
            continue
        res = api_post(cfg, "/api/node/v1/jobs/claim", {}, timeout=15)
        job = res.get("job") if isinstance(res, dict) else None
        if job and job.get("id"):
            execute_job(cfg, job)
        else:
            time.sleep(poll_sec)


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

        def do_POST(self) -> None:
            if self.path != "/api/local/chat":
                self._send_json(404, {"error": "Not found"})
                return
            if not STATE.llama_running:
                self._send_json(503, {"error": "Local llama-server is not running yet."})
                return
            if STATE.paused_reason:
                self._send_json(503, {"error": STATE.paused_reason})
                return
            length = int(self.headers.get("Content-Length") or "0")
            if length <= 0 or length > 64 * 1024:
                self._send_json(400, {"error": "Invalid request size"})
                return
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                prompt = str(body.get("prompt") or "").strip()
                if not prompt:
                    self._send_json(400, {"error": "Empty prompt"})
                    return
                hw = STATE.hardware or probe_hardware(Path(cfg["models_dir"]), cfg)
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
                self._send_json(500, {"error": str(exc)})

        def do_GET(self) -> None:
            if self.path == "/api/local/status":
                self._send_json(200, {
                    "version": VERSION,
                    "connected": STATE.connected,
                    "llama_running": STATE.llama_running,
                    "active_model": STATE.active_model,
                    "active_threads": STATE.active_threads,
                    "active_context": STATE.active_context,
                    "paused_reason": STATE.paused_reason,
                    "last_tok_per_sec": STATE.last_tok_per_sec,
                    "last_error": STATE.last_error,
                    "completed_requests": STATE.completed_requests,
                    "failed_requests": STATE.failed_requests,
                    "hardware": STATE.hardware,
                    "models": STATE.models_found,
                })
                return
            hw = STATE.hardware or {}
            compat = hw.get("compatibility") or {}
            bp = hw.get("build_profile") or {}
            badge = "STUDIO SYNCED" if STATE.connected else ("OFFLINE LOCAL" if STATE.llama_running else "STARTING")
            badge_bg = "#10b981" if STATE.connected else ("#3b82f6" if STATE.llama_running else "#f59e0b")
            bat = hw.get("battery_pct")
            bat_str = f"{bat}%" + (" (charging)" if hw.get("charging") else "") if bat is not None else "n/a"
            temp_str = f" · {hw['thermal_c']}°C ({hw.get('thermal_status')})" if hw.get("thermal_c") is not None else ""
            models_html = "".join(
                f"<li><code>{html.escape(m['filename'])}</code> — {m['size_mb']} MB · {html.escape(str(m.get('quantization') or '?'))} · "
                f"<strong>{html.escape(str(m.get('lifecycle_state') or 'installed'))}</strong></li>"
                for m in STATE.models_found
            ) or "<li>No .gguf models found yet.</li>"
            pause_html = f"<p style='color:#fbbf24;font-size:12px'><strong>Paused:</strong> {html.escape(STATE.paused_reason)}</p>" if STATE.paused_reason else ""
            page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>HAMBAK Android AI v{KIT_VERSION}</title>
<style>
*{{box-sizing:border-box}}body{{margin:0;background:#131314;color:#e3e3e3;font-family:system-ui,-apple-system,sans-serif;padding:clamp(12px,3vw,24px);max-width:980px;margin-inline:auto}}
.card{{background:#1e1f20;border:1px solid rgba(255,255,255,.09);border-radius:16px;padding:16px;margin-bottom:14px}}
.badge{{display:inline-block;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;background:{badge_bg};color:#0b1116;margin-left:6px}}
.grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;font-size:12px}}
.stat{{background:#131314;border-radius:10px;padding:9px 11px;word-break:break-word}}.stat span{{display:block;color:#8e918f;font-size:10px;text-transform:uppercase;margin-bottom:2px}}
textarea{{width:100%;background:#131314;color:#fff;border:1px solid rgba(255,255,255,.15);border-radius:12px;padding:12px;font:inherit;min-height:92px}}
button{{margin-top:10px;min-height:44px;background:#2f6fed;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-weight:600;cursor:pointer}}
pre{{white-space:pre-wrap;word-break:break-word;background:#131314;border-radius:10px;padding:12px;font-size:13.5px;min-height:52px}}
code{{background:#131314;padding:1px 5px;border-radius:5px;font-size:11.5px}}ul{{margin:8px 0 0;padding-left:18px;font-size:12.5px;line-height:1.6}}
@media(min-width:720px){{.layout{{display:grid;grid-template-columns:1.15fr .85fr;gap:14px;align-items:start}}}}
</style></head><body>
<h2>HAMBAK Android AI v{KIT_VERSION} <span class="badge">{badge}</span></h2>{pause_html}
<div class="layout"><div class="card"><strong>Direct On-Device Chat (Offline Local)</strong>
<p style="font-size:12px;color:#9aa0a6;margin:4px 0 10px">Runs strictly on this device. Zero cloud APIs or silent remote fallback.</p>
<textarea id="p" placeholder="Ask your on-device AI anything..."></textarea><button id="b" onclick="send()">Send to Device AI</button>
<div id="m" style="font-size:11.5px;color:#8e918f;margin-top:8px"></div><pre id="out">Ready.</pre></div>
<div><div class="card"><div class="grid">
<div class="stat"><span>Device</span>{html.escape(str(hw.get('device_model') or hw.get('abi') or 'Android'))}</div>
<div class="stat"><span>Profile</span>{html.escape(str(bp.get('profile_id') or 'n/a'))}</div>
<div class="stat"><span>Model</span>{html.escape(str(STATE.active_model or 'None loaded'))}</div>
<div class="stat"><span>Physical RAM</span>{html.escape(str(hw.get('ram_free_gb')))} / {html.escape(str(hw.get('ram_total_gb')))} GB</div>
<div class="stat"><span>Storage Free</span>{html.escape(str(hw.get('disk_free_gb')))} GB</div>
<div class="stat"><span>Power / Thermal</span>{html.escape(bat_str + temp_str)}</div>
<div class="stat"><span>Compatibility</span>{html.escape(str(compat.get('status') or 'unknown').upper())}</div>
<div class="stat"><span>Last Speed</span>{html.escape(str(STATE.last_tok_per_sec or '—'))} tok/s</div>
</div></div><div class="card"><strong>Local Models</strong><ul>{models_html}</ul></div></div></div>
<script>async function send(){{const b=document.getElementById('b'),o=document.getElementById('out'),m=document.getElementById('m');const p=document.getElementById('p').value.trim();if(!p)return;b.disabled=true;o.textContent='Thinking on device...';m.textContent='';try{{const r=await fetch('/api/local/chat',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{prompt:p}})}});const d=await r.json();if(!r.ok)throw new Error(d.error||'Failed');o.textContent=d.reply||'(empty)';m.textContent='OFFLINE LOCAL · '+d.model+' · '+d.tokens+' tok · '+d.tokens_per_sec+' tok/s · '+d.latency_ms+' ms';}}catch(e){{o.textContent='Error: '+e.message;}}finally{{b.disabled=false;}}}}</script></body></html>"""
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


def cmd_diag(cfg: Dict[str, Any], as_json: bool = False) -> None:
    models_dir = Path(cfg["models_dir"])
    hw = probe_hardware(models_dir, cfg)
    exe = find_llama_server(cfg)
    report = {
        "version": VERSION,
        "generated_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "base_dir": str(BASE_DIR),
        "config_present": CONFIG_PATH.exists(),
        "node_token_configured": bool(cfg.get("node_token")),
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
        print(f"Binary Check:  version_ok={rb.get('version_ok')} elf={rb.get('elf_arch')} size={rb.get('size_mb')}MB libs={len(rb.get('needed_libs') or [])}")
        print(f"Models Found:  {len(report['models'])}")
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
    ok, msg = download_with_resume(
        url, dest,
        {"Authorization": f"Bearer {str(cfg['node_token']).strip()}", "User-Agent": VERSION},
        expected_bytes=expected_bytes,
        expected_sha256=str(chosen.get("checksum_sha256") or ""),
    )
    if not ok:
        print(f"[ERROR] {msg}")
        sys.exit(1)
    print(f"[OK] {msg}")


def cmd_test_local(cfg: Dict[str, Any], model_arg: Optional[str] = None) -> None:
    models_dir = Path(cfg["models_dir"])
    hw = probe_hardware(models_dir, cfg)
    STATE.hardware = hw
    models = scan_models(models_dir, hw=hw)
    chosen = Path(model_arg) if model_arg else next((Path(m["path"]) for m in models if m.get("standalone_llm")), None)
    if not chosen or not chosen.is_file():
        print("[ERROR] No standalone .gguf model found to test.")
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


def cmd_run(cfg: Dict[str, Any]) -> None:
    STATE.verified_models = load_verified_models()
    models_dir = Path(cfg["models_dir"])
    STATE.hardware = probe_hardware(models_dir, cfg)
    STATE.models_found = scan_models(models_dir, hw=STATE.hardware)
    compat = STATE.hardware.get("compatibility") or {}
    if not compat.get("can_install", True):
        print("[UNSUPPORTED] Device does not meet minimum requirements:")
        for blk in compat.get("blockers") or []:
            print(f"  - {blk}")
        sys.exit(2)

    chosen: Optional[Path] = None
    if cfg.get("active_model_file"):
        cand = Path(cfg["active_model_file"])
        if not cand.is_absolute():
            cand = models_dir / cand
        if cand.is_file():
            info = inspect_gguf(cand, hw=STATE.hardware)
            if info.get("is_mmproj"):
                print(f"[BLOCKED] {cand.name} is a vision projector (mmproj), NOT a standalone text LLM!")
                sys.exit(1)
            chosen = cand
    else:
        for m in STATE.models_found:
            if m.get("standalone_llm"):
                chosen = Path(m["path"])
                break

    def _cleanup(*_args: Any) -> None:
        print("\n[ANDROID] Shutting down cleanly...")
        stop_llama_server()
        release_wake_lock()
        sys.exit(0)

    signal.signal(signal.SIGINT, _cleanup)
    signal.signal(signal.SIGTERM, _cleanup)
    if cfg.get("wake_lock", True):
        acquire_wake_lock(True)

    exe = find_llama_server(cfg)
    if exe:
        ver = verify_llama_binary(exe, cfg)
        STATE.llama_version = ver.get("version_output")
    if chosen and cfg.get("auto_start_llama", True):
        start_llama_server(cfg, chosen)
    elif not chosen:
        print(f"[WARN] No standalone .gguf found in {models_dir}.")

    status_port = int(cfg.get("status_port", 8090))
    httpd = ThreadingHTTPServer(("127.0.0.1", status_port), make_handler(cfg))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    threading.Thread(target=heartbeat_loop, args=(cfg,), daemon=True).start()
    print(f"[ANDROID] Local chat & status ready at http://127.0.0.1:{status_port}")
    try:
        worker_loop(cfg)
    finally:
        stop_llama_server()
        release_wake_lock()


def main() -> None:
    cfg = load_config()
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
        info = verify_llama_binary(exe, cfg)
        print(json.dumps(info, indent=2) if as_json else json.dumps(info, indent=2))
    elif cmd == "install-runtime":
        cmd_install_runtime(cfg, force="--force" in args)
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
    elif cmd in ("run", "start"):
        cmd_run(cfg)
    else:
        print(__doc__)
        sys.exit(1)


if __name__ == "__main__":
    main()
