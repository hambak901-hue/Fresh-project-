#!/usr/bin/env python3
"""
HAMBAK Universal Android Private AI Node — Device-Independent ARM64 Runtime.
Zero external pip dependencies (Python 3.9+ stdlib only).

Supports a broad range of compatible ARM64 Android phones and tablets without
root, VPS, paid cloud APIs, or laptop dependency.

Modes:
  python3 hambak_android_node.py probe [--json]       Full hardware, ISA, thermal & RAM report
  python3 hambak_android_node.py check [--json]       Pre-install compatibility report & exit code
  python3 hambak_android_node.py models               List HAMBAK Library GGUFs with fit checks
  python3 hambak_android_node.py download <id|index>  Download & SHA-256 verify a GGUF locally
  python3 hambak_android_node.py run                  Start local llama-server + offline UI + Studio sync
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
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

VERSION = "hambak-android-node-1.1.1"
BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = BASE_DIR / "config.json"
DEFAULT_MODELS_DIR = BASE_DIR / "models"

DEFAULT_CONFIG: Dict[str, Any] = {
    "server_url": "https://hambaktech.com.ng",
    "node_token": "",
    "device_class": "android_local",
    "is_always_on": False,
    "max_concurrent": 1,
    "accepts_tasks": True,
    "llama_server_path": "",
    "models_dir": str(DEFAULT_MODELS_DIR),
    "active_model_file": "",
    "llama_host": "127.0.0.1",
    "llama_port": 8089,
    "status_port": 8090,
    "context_size": 0,      # 0 = auto-select from physical RAM
    "cpu_threads": 0,       # 0 = auto-select from CPU core count
    "heartbeat_interval_sec": 12,
    "poll_interval_sec": 1.8,
    "max_tokens_default": 0, # 0 = auto-select from physical RAM
    "auto_start_llama": True,
    "wake_lock": True,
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
        self.llama_running = False
        self.llama_proc: Optional[subprocess.Popen] = None
        self.hardware: Dict[str, Any] = {}
        self.models_found: List[Dict[str, Any]] = []
        self.wake_lock_active = False


STATE = NodeState()


def load_config() -> Dict[str, Any]:
    cfg = dict(DEFAULT_CONFIG)
    if CONFIG_PATH.exists():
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
        cfg["context_size"] = max(512, min(8192, int(env_ctx)))
    env_thr = os.environ.get("HAMBAK_CPU_THREADS", "").strip()
    if env_thr.isdigit():
        cfg["cpu_threads"] = max(1, min(12, int(env_thr)))
    return cfg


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
    Extended/virtual RAM (RAM Plus, MemFusion, Memory Extension, DRE) appears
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

    # Fallback: read readable sysfs thermal zones (no root needed if OEM permits)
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
                    if 5.0 <= c <= 110.0:
                        if best_c is None or c > best_c:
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
    """Recommend GGUF sizes, context, and max tokens from PHYSICAL RAM only."""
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
            "recommended": "Not recommended — Android uses most RAM; use Always-On Server from Studio",
            "recommended_context": 512,
            "recommended_max_tokens": 128,
        }
    if ram_total_gb < 4.5:
        return {
            "tier": "Entry (3–4 GB physical RAM)",
            "max_safe_gguf_gb": 1.1,
            "recommended": "135M–1B Q4_K_M / Q2_K",
            "recommended_context": 1024,
            "recommended_max_tokens": 256,
        }
    if ram_total_gb < 6.8:
        return {
            "tier": "Mid (6 GB physical RAM)",
            "max_safe_gguf_gb": 2.2,
            "recommended": "1B–3B Q4_K_M",
            "recommended_context": 2048,
            "recommended_max_tokens": 384,
        }
    if ram_total_gb < 10.5:
        return {
            "tier": "Upper-Mid (8 GB physical RAM)",
            "max_safe_gguf_gb": 3.2,
            "recommended": "1.5B–3B Q4_K_M sweet spot; 4B Q4 tight",
            "recommended_context": 2048,
            "recommended_max_tokens": 384,
        }
    if ram_total_gb < 14.5:
        return {
            "tier": "High (12 GB physical RAM)",
            "max_safe_gguf_gb": 5.2,
            "recommended": "3B–7B Q4_K_M (monitor thermals)",
            "recommended_context": 4096,
            "recommended_max_tokens": 512,
        }
    return {
        "tier": "Flagship / Tablet (16+ GB physical RAM)",
        "max_safe_gguf_gb": 7.5,
        "recommended": "7B–8B Q4_K_M (14B Q3 tight if apps closed)",
        "recommended_context": 4096,
        "recommended_max_tokens": 512,
    }


def recommended_thread_count(cores: int) -> int:
    # Avoid saturating all big.LITTLE cores on phones/tablets to keep Android responsive & cooler
    if cores >= 10:
        return 6
    if cores >= 6:
        return 4
    if cores >= 4:
        return max(2, cores - 1)
    return max(1, cores)


def select_llama_build_profile(abi: str, cpu_arch: str, cpu_features: List[str]) -> Dict[str, Any]:
    """Choose a compatible llama.cpp CMake build profile from detected hardware."""
    abi_l = (abi or "").lower()
    feats = set(f.upper() for f in cpu_features)
    if cpu_arch == "arm64" or abi_l in SUPPORTED_ARM64_ABIS:
        if "I8MM" in feats and "DOTPROD" in feats and "FP16" in feats:
            return {
                "profile_id": "arm64_v8_4_i8mm_dotprod_fp16",
                "label": "ARM64 fast (DOTPROD + FP16 + I8MM)",
                "march_flag": "-march=armv8.2-a+dotprod+fp16+i8mm",
                "fallback_march_flag": "-march=armv8-a+simd",
                "cmake_native": False,
                "supported": True,
            }
        if "DOTPROD" in feats and "FP16" in feats:
            return {
                "profile_id": "arm64_v8_2_dotprod_fp16",
                "label": "ARM64 accelerated (DOTPROD + FP16)",
                "march_flag": "-march=armv8.2-a+dotprod+fp16",
                "fallback_march_flag": "-march=armv8-a+simd",
                "cmake_native": False,
                "supported": True,
            }
        if "DOTPROD" in feats:
            return {
                "profile_id": "arm64_v8_2_dotprod",
                "label": "ARM64 accelerated (DOTPROD)",
                "march_flag": "-march=armv8.2-a+dotprod",
                "fallback_march_flag": "-march=armv8-a+simd",
                "cmake_native": False,
                "supported": True,
            }
        return {
            "profile_id": "arm64_v8_0_baseline",
            "label": "ARM64 portable baseline (NEON/ASIMD)",
            "march_flag": "-march=armv8-a+simd",
            "fallback_march_flag": "",
            "cmake_native": False,
            "supported": True,
        }
    if cpu_arch == "x86_64" and not is_android_env():
        return {
            "profile_id": "linux_x86_64_host",
            "label": "Linux x86_64 (non-Android test host)",
            "march_flag": "",
            "fallback_march_flag": "",
            "cmake_native": True,
            "supported": True,
        }
    return {
        "profile_id": "unsupported",
        "label": f"Unsupported ABI/architecture ({abi or cpu_arch})",
        "march_flag": "",
        "fallback_march_flag": "",
        "cmake_native": False,
        "supported": False,
    }


def evaluate_compatibility(hw: Dict[str, Any]) -> Dict[str, Any]:
    """Return honest pre-install compatibility report without crashing."""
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
        reasons_block.append(
            f"32-bit or non-ARM64 Android ABI detected ('{abi or cpu_arch}'). "
            "HAMBAK Android AI requires 64-bit ARM64 (arm64-v8a / aarch64)."
        )
    elif android_env and cpu_arch != "arm64" and abi not in SUPPORTED_ARM64_ABIS:
        reasons_block.append(
            f"Unsupported Android CPU architecture ('{abi or cpu_arch}'). Expected arm64-v8a / aarch64."
        )

    if form == "wear_os":
        reasons_block.append("Wear OS watches do not have sufficient RAM, cooling, or battery for local llama.cpp.")

    if isinstance(sdk_int, int):
        if sdk_int < 24:
            reasons_block.append(
                f"Android SDK {sdk_int} (older than Android 7.0) is unsupported by modern Termux and llama.cpp."
            )
        elif sdk_int < 26:
            reasons_warn.append(
                f"Android SDK {sdk_int} (Android 7.x) is minimum only; Android 8.0+ (SDK 26+) is recommended."
            )

    if isinstance(ram_total, (int, float)):
        if ram_total < 2.5:
            reasons_block.append(
                f"Physical RAM is {ram_total:.2f} GB (<2.5 GB minimum). Android leaves too little memory for local LLM inference."
            )
        elif ram_total < 4.5:
            reasons_warn.append(
                f"Physical RAM is {ram_total:.2f} GB — limited to ultra-tiny models (135M–1B Q4_K_M / Q2_K, ctx 1024)."
            )

    if isinstance(disk_free, (int, float)):
        if disk_free < 2.0:
            reasons_block.append(
                f"Free storage is {disk_free:.2f} GB (<2.0 GB needed for toolchain + at least one small GGUF model)."
            )
        elif disk_free < 5.0:
            reasons_warn.append(
                f"Free storage is {disk_free:.2f} GB — enough for 1 small model only; keep 1.5+ GB free for Android."
            )

    thermal_status = str(hw.get("thermal_status") or "unknown")
    if thermal_status == "hot_throttle_risk":
        reasons_warn.append(
            f"Device temperature is high ({hw.get('thermal_c')}°C). Let it cool before compiling or running long replies."
        )

    if hw.get("swap_total_gb"):
        reasons_info.append(
            f"Detected {hw['swap_total_gb']:.1f} GB swap/extended RAM — excluded from model sizing because flash swap is too slow."
        )

    if reasons_block:
        status = "unsupported"
    elif reasons_warn:
        status = "limited"
    else:
        status = "supported"

    return {
        "status": status,
        "can_install": status != "unsupported",
        "blockers": reasons_block,
        "warnings": reasons_warn,
        "notes": reasons_info,
    }


def probe_hardware(models_dir: Path, cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    ram_total, ram_free, swap_total = get_memory_info_gb()
    disk_free_gb: Optional[float] = None
    storage_total_gb: Optional[float] = None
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


def inspect_gguf(path: Path) -> Dict[str, Any]:
    info: Dict[str, Any] = {
        "filename": path.name,
        "path": str(path),
        "size_mb": round(path.stat().st_size / (1024**2), 1),
        "is_gguf": False,
        "architecture": None,
        "quantization": None,
        "is_mmproj": False,
        "standalone_llm": False,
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
                if key in ("general.architecture", "general.name", "general.file_type", "general.type", "clip.projector_type", "clip.has_vision_encoder"):
                    kv[key] = val
            arch = str(kv.get("general.architecture") or "").lower()
            info["architecture"] = arch or None
            ft = kv.get("general.file_type")
            if isinstance(ft, int):
                info["quantization"] = FILE_TYPES.get(ft, f"FT_{ft}")
            lower = (path.name + " " + str(kv.get("general.name") or "") + " " + arch).lower()
            is_mmproj = arch in ("clip", "mmproj", "vision") or "mmproj" in lower or bool(kv.get("clip.has_vision_encoder"))
            info["is_mmproj"] = is_mmproj
            info["standalone_llm"] = not is_mmproj and bool(arch)
    except Exception as exc:
        info["error"] = str(exc)
    return info


def scan_models(models_dir: Path) -> List[Dict[str, Any]]:
    models_dir.mkdir(parents=True, exist_ok=True)
    return [inspect_gguf(p) for p in sorted(models_dir.glob("*.gguf"))]


def find_llama_server(cfg: Dict[str, Any]) -> Optional[Path]:
    explicit = str(cfg.get("llama_server_path") or "").strip()
    if explicit and Path(explicit).is_file():
        return Path(explicit)
    for candidate in (
        BASE_DIR / "bin" / "llama-server",
        BASE_DIR / "llama-server",
        Path.home() / "hambak-ai" / "bin" / "llama-server",
        Path.home() / "llama.cpp" / "build" / "bin" / "llama-server",
    ):
        if candidate.is_file():
            return candidate
    w = shutil.which("llama-server")
    return Path(w) if w else None


def acquire_wake_lock(enabled: bool) -> None:
    if not enabled or not shutil.which("termux-wake-lock"):
        return
    try:
        subprocess.run(["termux-wake-lock"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
        STATE.wake_lock_active = True
        print("[POWER] Acquired termux-wake-lock (keeps inference alive while screen is off).")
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
    """Return (threads, context_size, max_tokens_default) adapted to actual device hardware."""
    cfg_threads = int(cfg.get("cpu_threads") or 0)
    threads = cfg_threads if cfg_threads > 0 else int(hw.get("recommended_threads") or 2)
    threads = max(1, min(12, threads))

    cfg_ctx = int(cfg.get("context_size") or 0)
    ctx = cfg_ctx if cfg_ctx > 0 else int(hw.get("recommended_context") or 1024)
    ctx = max(512, min(8192, ctx))

    cfg_max_tok = int(cfg.get("max_tokens_default") or 0)
    max_tok = cfg_max_tok if cfg_max_tok > 0 else int(hw.get("recommended_max_tokens") or 256)
    max_tok = max(64, min(1536, max_tok))
    return threads, ctx, max_tok


def start_llama_server(cfg: Dict[str, Any], model_path: Path) -> bool:
    exe = find_llama_server(cfg)
    if not exe:
        STATE.last_error = "llama-server not found. Run install_android_termux.sh first."
        print(f"[ERROR] {STATE.last_error}")
        return False
    stop_llama_server()
    hw = STATE.hardware or probe_hardware(Path(cfg["models_dir"]), cfg)
    threads, ctx, _ = resolve_effective_tuning(cfg, hw)
    cmd = [
        str(exe),
        "-m", str(model_path),
        "--host", str(cfg["llama_host"]),
        "--port", str(cfg["llama_port"]),
        "-c", str(ctx),
        "-t", str(threads),
        "--parallel", "1",
    ]
    print(f"[LLAMA] Starting local server ({threads} threads, ctx {ctx}): {' '.join(cmd)}")
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        STATE.llama_proc = proc
        STATE.active_model = model_path.name
        health_url = f"http://{cfg['llama_host']}:{cfg['llama_port']}/health"
        deadline = time.time() + 90
        while time.time() < deadline:
            if proc.poll() is not None:
                err = (proc.stderr.read() if proc.stderr else b"").decode("utf-8", errors="ignore")[-400:]
                STATE.last_error = f"llama-server exited early: {err}"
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
        STATE.last_error = "Timed out waiting for llama-server /health."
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
            proc.wait(timeout=5)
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
    headers = {
        "Authorization": f"Bearer {token}",
        "User-Agent": VERSION,
    }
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


def classify_fit(size_bytes: int, ram_total_gb: Optional[float], is_mmproj: bool) -> str:
    if is_mmproj:
        return "MMPROJ (projector)"
    size_gb = size_bytes / (1024**3)
    if ram_total_gb is None:
        return "CHECK RAM"
    tier = compute_recommended_tier(ram_total_gb)
    max_safe = float(tier["max_safe_gguf_gb"])
    if max_safe <= 0:
        return "TOO LARGE (avoid)"
    if size_gb <= max_safe * 0.72:
        return "FIT (recommended)"
    if size_gb <= max_safe:
        return "TIGHT (close apps)"
    return "TOO LARGE (avoid)"


def print_probe_report(hw: Dict[str, Any], cfg: Dict[str, Any], include_models: bool = True) -> None:
    compat = hw.get("compatibility") or {}
    bp = hw.get("build_profile") or {}
    isa_label = "ARM64 ISA" if hw.get("cpu_arch") == "arm64" else "CPU Features"
    print("=== HAMBAK Android AI Hardware & Compatibility Report ===")
    print(f"Status:        {str(compat.get('status', 'unknown')).upper()}")
    print(f"Device:        {hw.get('device_model') or 'Generic Android/Linux device'} ({hw.get('form_factor')})")
    print(f"SoC / Arch:    {hw.get('soc_model') or 'unknown'} | Arch: {hw.get('cpu_arch')} | ABI: {hw.get('abi') or hw.get('machine')}")
    print(f"Android:       {hw.get('android_version') or 'n/a'} (SDK {hw.get('sdk_int') or 'n/a'})")
    print(f"CPU Cores:     {hw.get('cpu_cores')} (auto threads: {hw.get('recommended_threads')})")
    print(f"{isa_label + ':':<14} {', '.join(hw.get('cpu_features') or ['baseline / unknown'])}")
    print(f"Build Profile: {bp.get('label') or 'unknown'}")
    print(f"Physical RAM:  {hw.get('ram_free_gb')} GB free / {hw.get('ram_total_gb')} GB total")
    if hw.get("swap_total_gb"):
        print(f"Extended/Swap: {hw.get('swap_total_gb')} GB (excluded from model sizing)")
    print(f"Storage Free:  {hw.get('disk_free_gb')} GB / {hw.get('storage_total_gb')} GB total")
    if hw.get("battery_pct") is not None or hw.get("thermal_c") is not None:
        bat = f"{hw['battery_pct']}%" if hw.get("battery_pct") is not None else "n/a"
        chg = "charging" if hw.get("charging") else ("on battery" if hw.get("charging") is False else "power n/a")
        temp = f"{hw['thermal_c']}°C ({hw.get('thermal_status')})" if hw.get("thermal_c") is not None else "temp n/a"
        print(f"Power/Thermal: {bat} ({chg}) · {temp}")
    print(f"Model Tier:    {hw.get('recommended_tier')}")
    print(f"Sweet Spot:    {hw.get('recommended_models')}")
    print(f"Auto Tuning:   ctx={hw.get('recommended_context')} · threads={hw.get('recommended_threads')} · max_tokens={hw.get('recommended_max_tokens')}")
    for blk in compat.get("blockers") or []:
        print(f"[UNSUPPORTED]  {blk}")
    for wrn in compat.get("warnings") or []:
        print(f"[WARNING]      {wrn}")
    for note in compat.get("notes") or []:
        print(f"[NOTE]         {note}")
    if include_models:
        exe = find_llama_server(cfg)
        print(f"llama-server:  {exe if exe else 'NOT INSTALLED YET (run install_android_termux.sh)'}")
        models = scan_models(Path(cfg["models_dir"]))
        print(f"Local GGUFs:   {len(models)} in {cfg['models_dir']}")
        for m in models:
            role = "mmproj (NOT standalone)" if m.get("is_mmproj") else "standalone LLM"
            print(f"  - {m['filename']} ({m['size_mb']} MB, {m.get('quantization') or '?'}, {role})")


def cmd_probe(cfg: Dict[str, Any], as_json: bool = False) -> None:
    hw = probe_hardware(Path(cfg["models_dir"]), cfg)
    if as_json:
        print(json.dumps(hw, indent=2))
        return
    print_probe_report(hw, cfg, include_models=True)


def cmd_check(cfg: Dict[str, Any], as_json: bool = False) -> None:
    hw = probe_hardware(Path(cfg["models_dir"]), cfg)
    if as_json:
        print(json.dumps(hw, indent=2))
    else:
        print_probe_report(hw, cfg, include_models=False)
    if not (hw.get("compatibility") or {}).get("can_install", True):
        sys.exit(2)


def fetch_remote_models(cfg: Dict[str, Any]) -> List[Dict[str, Any]]:
    if not cfg.get("node_token"):
        print("[ERROR] Missing node_token in config.json. Register an Android Local Device in Private AI Studio first.")
        sys.exit(1)
    res = api_request(cfg, "GET", "/api/node/v1/models", timeout=20)
    if not res or not isinstance(res.get("models"), list):
        print(f"[ERROR] Could not fetch model library: {STATE.last_error or 'unknown error'}")
        sys.exit(1)
    return res["models"]


def cmd_models(cfg: Dict[str, Any]) -> None:
    hw = probe_hardware(Path(cfg["models_dir"]), cfg)
    models = fetch_remote_models(cfg)
    print(f"=== HAMBAK Model Library ({len(models)} models) — Physical RAM: {hw.get('ram_total_gb')} GB ===")
    for idx, m in enumerate(models, 1):
        size_bytes = int(m.get("actual_size_bytes") or m.get("size_bytes") or 0)
        size_mb = round(size_bytes / (1024**2), 1)
        ready = "READY" if m.get("download_ready") else "MISSING"
        fit = classify_fit(size_bytes, hw.get("ram_total_gb"), bool(m.get("is_mmproj")))
        print(f"[{idx}] {m.get('name') or m.get('original_filename')} ({size_mb} MB) | {ready} | {fit}")
        print(f"    id={m.get('id')}  file={m.get('original_filename') or '-'}")
    print("\nDownload one directly to this device with:")
    print("  python3 hambak_android_node.py download <number_or_id>")


def cmd_download(cfg: Dict[str, Any], target: str) -> None:
    hw = probe_hardware(Path(cfg["models_dir"]), cfg)
    models = fetch_remote_models(cfg)
    chosen = None
    if target.isdigit():
        idx = int(target) - 1
        if 0 <= idx < len(models):
            chosen = models[idx]
    if chosen is None:
        for m in models:
            if str(m.get("id")) == target or str(m.get("original_filename")) == target:
                chosen = m
                break
    if not chosen:
        print(f"[ERROR] Model '{target}' not found in HAMBAK Model Library.")
        sys.exit(1)
    if not chosen.get("download_ready"):
        print("[ERROR] Model file is not ready on the server.")
        sys.exit(1)

    expected_bytes = int(chosen.get("actual_size_bytes") or chosen.get("size_bytes") or 0)
    expected_sha = str(chosen.get("checksum_sha256") or "").strip().lower()
    models_dir = Path(cfg["models_dir"])
    models_dir.mkdir(parents=True, exist_ok=True)
    free_bytes = shutil.disk_usage(str(models_dir)).free

    fname = sanitize_filename(str(chosen.get("original_filename") or f"{chosen['id']}.gguf"))
    if not fname.lower().endswith(".gguf"):
        fname += ".gguf"
    dest = models_dir / fname
    tmp = models_dir / f".{fname}.part"

    existing_bytes = tmp.stat().st_size if tmp.exists() else 0
    if expected_bytes > 0 and existing_bytes > expected_bytes:
        tmp.unlink(missing_ok=True)
        existing_bytes = 0

    needed_bytes = max(0, expected_bytes - existing_bytes)
    if expected_bytes > 0 and free_bytes < needed_bytes + (512 * 1024 * 1024):
        print(
            f"[ERROR] Not enough free storage: need ~{round((needed_bytes + 512*1024*1024)/(1024**3), 2)} GB, "
            f"have {round(free_bytes/(1024**3), 2)} GB."
        )
        sys.exit(1)

    fit = classify_fit(expected_bytes, hw.get("ram_total_gb"), bool(chosen.get("is_mmproj")))
    if "TOO LARGE" in fit:
        print(f"[WARN] This model is marked '{fit}' for {hw.get('ram_total_gb')} GB physical RAM.")

    dl_path = str(chosen.get("download_endpoint") or f"/api/node/v1/models/{urllib.parse.quote(str(chosen['id']))}/download")
    url = f"{str(cfg['server_url']).rstrip('/')}{dl_path}"
    min_chunk_bytes = 1024 * 1024          # 1 MiB floor if server requests smaller chunks
    max_chunk_bytes = 64 * 1024 * 1024     # 64 MiB ceiling
    default_chunk_bytes = 16 * 1024 * 1024 # 16 MiB — safely below LiteSpeed's ~500 MiB response cap
    server_rec = int(chosen.get("download_recommended_chunk_bytes") or 0)
    chunk_size = max(min_chunk_bytes, min(max_chunk_bytes, server_rec)) if server_rec > 0 else default_chunk_bytes

    print(f"[DL] Downloading {fname} ({round(expected_bytes / (1024**2), 1)} MB) via resumable HTTP Range chunks -> {dest}")
    if existing_bytes > 0:
        print(f"[DL] Resuming from {round(existing_bytes / (1024**2), 1)} MB existing partial file.")

    got = existing_bytes
    total_bytes = expected_bytes
    started = time.time()
    bytes_this_session = 0
    last_print = 0.0
    max_retries = 4

    try:
        mode = "ab" if existing_bytes > 0 else "wb"
        with open(tmp, mode) as out:
            while True:
                if total_bytes > 0 and got >= total_bytes:
                    break
                success = False
                is_full_response = False
                chunk_bytes_read = 0
                last_exc: Optional[Exception] = None

                for attempt in range(1, max_retries + 1):
                    range_end = min(got + chunk_size - 1, total_bytes - 1) if total_bytes > 0 else (got + chunk_size - 1)
                    req = urllib.request.Request(
                        url,
                        method="GET",
                        headers={
                            "Authorization": f"Bearer {str(cfg['node_token']).strip()}",
                            "User-Agent": VERSION,
                            "Range": f"bytes={got}-{range_end}",
                        },
                    )
                    attempt_bytes = 0
                    try:
                        with urllib.request.urlopen(req, timeout=120) as resp:
                            status = getattr(resp, "status", resp.getcode())
                            if status not in (200, 206):
                                raise RuntimeError(f"Unexpected HTTP {status}")
                            if status == 200 and got > 0:
                                raise RuntimeError("Server returned full 200 instead of 206 Partial Content during resume.")
                            is_full_response = (status == 200)

                            cr = str(resp.headers.get("Content-Range") or "")
                            m_cr = re.match(r"bytes\s+(\d+)-(\d+)/(\d+|\*)", cr, re.I)
                            if status == 206 and m_cr:
                                cr_start = int(m_cr.group(1))
                                if cr_start != got:
                                    raise RuntimeError(f"Content-Range start mismatch: expected {got}, got {cr_start}")
                                if m_cr.group(3) != "*":
                                    total_bytes = int(m_cr.group(3))
                            else:
                                x_size = str(resp.headers.get("X-Model-Size-Bytes") or "")
                                if x_size.isdigit() and int(x_size) > 0:
                                    total_bytes = int(x_size)

                            x_max = str(resp.headers.get("X-Max-Chunk-Bytes") or "")
                            if x_max.isdigit() and int(x_max) >= min_chunk_bytes:
                                chunk_size = min(chunk_size, int(x_max))

                            x_sha = str(resp.headers.get("X-Checksum-SHA256") or "").strip().lower()
                            if not expected_sha and re.fullmatch(r"[a-f0-9]{64}", x_sha):
                                expected_sha = x_sha

                            start_pos = out.tell()
                            try:
                                while True:
                                    buf = resp.read(256 * 1024)
                                    if not buf:
                                        break
                                    out.write(buf)
                                    attempt_bytes += len(buf)
                                    now = time.time()
                                    if now - last_print >= 1.0:
                                        cur = got + attempt_bytes
                                        pct = f"{(cur * 100.0 / total_bytes):.1f}%" if total_bytes > 0 else f"{round(cur/(1024**2),1)} MB"
                                        speed = round(((bytes_this_session + attempt_bytes) / (1024**2)) / max(0.2, now - started), 2)
                                        print(f"\r[DL] {pct} ({speed} MB/s)   ", end="", flush=True)
                                        last_print = now
                                out.flush()
                            except Exception:
                                out.flush()
                                out.seek(start_pos)
                                out.truncate(start_pos)
                                raise

                            chunk_bytes_read = attempt_bytes
                            success = True
                            break
                    except urllib.error.HTTPError as exc:
                        last_exc = exc
                        if exc.code == 413 and chunk_size > min_chunk_bytes:
                            chunk_size = max(min_chunk_bytes, chunk_size // 2)
                            print(f"\n[DL] Server returned HTTP 413; reducing chunk size to {round(chunk_size / (1024**2), 1)} MB and retrying...")
                            continue
                        if exc.code == 416 and total_bytes > 0 and got >= total_bytes:
                            success = True
                            chunk_bytes_read = 0
                            break
                        if exc.code in (429, 500, 502, 503, 504) and attempt < max_retries:
                            time.sleep(1.5 * attempt)
                            continue
                        raise
                    except Exception as exc:
                        last_exc = exc
                        if attempt < max_retries:
                            time.sleep(1.5 * attempt)
                            continue
                        raise

                if not success:
                    raise RuntimeError(f"Chunk download failed at byte {got}: {last_exc}")

                got += chunk_bytes_read
                bytes_this_session += chunk_bytes_read
                if is_full_response:
                    break
                if chunk_bytes_read == 0:
                    if total_bytes > 0 and got < total_bytes:
                        raise RuntimeError(f"Unexpected empty chunk at byte {got} of {total_bytes}.")
                    break
        print()
    except KeyboardInterrupt:
        print(f"\n[DL] Paused at {round(got / (1024**2), 1)} MB. Re-run the same command to resume.")
        sys.exit(130)
    except Exception as exc:
        print(f"\n[ERROR] Download failed: {exc}")
        print(f"[INFO] Partial file kept at {tmp} ({round(got / (1024**2), 1)} MB) so re-running resumes automatically.")
        sys.exit(1)

    if total_bytes > 0 and got != total_bytes:
        print(f"[ERROR] Incomplete download: got {got} bytes, expected {total_bytes} bytes. Re-run to resume.")
        sys.exit(1)

    if fname.lower().endswith(".gguf"):
        with open(tmp, "rb") as fh:
            magic = fh.read(4)
        if magic != b"GGUF":
            tmp.unlink(missing_ok=True)
            print(f"[ERROR] Downloaded file does not have a valid GGUF header (got {magic!r}). Removed.")
            sys.exit(1)

    print("[DL] Verifying SHA-256 checksum on device...")
    hasher = hashlib.sha256()
    with open(tmp, "rb") as fh:
        while True:
            buf = fh.read(1024 * 1024)
            if not buf:
                break
            hasher.update(buf)
    actual_sha = hasher.hexdigest().lower()
    if expected_sha and actual_sha != expected_sha:
        tmp.unlink(missing_ok=True)
        print(f"[ERROR] SHA-256 mismatch! Expected {expected_sha[:16]}…, got {actual_sha[:16]}…. File removed.")
        sys.exit(1)

    tmp.replace(dest)
    print(f"[OK] Saved {dest} ({round(got/(1024**2), 1)} MB) — SHA-256 {'VERIFIED' if expected_sha else 'not provided by server'}.")


def execute_job(cfg: Dict[str, Any], job: Dict[str, Any]) -> None:
    job_id = str(job["id"])
    messages = job.get("messages") or []
    options = job.get("options") or {}
    hw = STATE.hardware or probe_hardware(Path(cfg["models_dir"]), cfg)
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
                "max_tokens": max(32, min(1536, max_tokens)),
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
        if (now - last_scan) >= 30.0 or not STATE.models_found:
            try:
                STATE.models_found = scan_models(models_dir)
                last_scan = now
            except Exception:
                pass
        STATE.hardware = probe_hardware(models_dir, cfg)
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
                "is_mmproj": bool(m.get("is_mmproj")),
                "standalone_llm": bool(m.get("standalone_llm")),
            }
            for m in STATE.models_found[:50]
        ]
        accepts_tasks = bool(cfg.get("accepts_tasks", True)) and STATE.llama_running and bool(STATE.active_model)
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
    while True:
        if not STATE.llama_running or not cfg.get("node_token"):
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
                max_tok = max(32, min(1024, int(body.get("max_tokens") or default_max_tok)))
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
                self._send_json(200, {
                    "reply": reply,
                    "model": STATE.active_model,
                    "tokens": comp_tok,
                    "tokens_per_sec": tps,
                    "latency_ms": int(elapsed * 1000),
                })
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

        def do_GET(self) -> None:
            hw = STATE.hardware or {}
            compat = hw.get("compatibility") or {}
            badge = "STUDIO SYNCED" if STATE.connected else ("OFFLINE LOCAL" if STATE.llama_running else "STARTING")
            badge_bg = "#10b981" if STATE.connected else ("#3b82f6" if STATE.llama_running else "#f59e0b")
            bat = hw.get("battery_pct")
            bat_str = f"{bat}%" + (" (charging)" if hw.get("charging") else "") if bat is not None else "n/a"
            temp_str = f" · {hw['thermal_c']}°C" if hw.get("thermal_c") is not None else ""
            isa_label = "ARM64 ISA" if hw.get("cpu_arch") == "arm64" else "CPU Features"
            models_html = "".join(
                f"<li><code>{html.escape(m['filename'])}</code> — {m['size_mb']} MB · {html.escape(str(m.get('quantization') or '?'))} · "
                f"{'<strong>mmproj (not standalone)</strong>' if m.get('is_mmproj') else 'standalone LLM'}</li>"
                for m in STATE.models_found
            ) or "<li>No .gguf models found yet. Run <code>python3 hambak_android_node.py models</code> to download one.</li>"
            page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>HAMBAK Android AI</title>
<style>
*{{box-sizing:border-box}}
body{{margin:0;background:#131314;color:#e3e3e3;font-family:system-ui,-apple-system,sans-serif;padding:clamp(12px,3vw,24px);max-width:960px;margin-inline:auto}}
.card{{background:#1e1f20;border:1px solid rgba(255,255,255,.09);border-radius:16px;padding:clamp(12px,2.5vw,18px);margin-bottom:14px}}
.badge{{display:inline-block;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;background:{badge_bg};color:#0b1116;vertical-align:middle;margin-left:6px}}
h2{{margin:0 0 12px;font-size:clamp(18px,3.2vw,22px);line-height:1.25}}
.grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;font-size:12px}}
.stat{{background:#131314;border-radius:10px;padding:9px 11px;min-width:0;word-break:break-word}}
.stat span{{display:block;color:#8e918f;font-size:10px;text-transform:uppercase;letter-spacing:.04em;margin-bottom:2px}}
code{{background:#131314;padding:1px 5px;border-radius:5px;font-size:11.5px;word-break:break-all}}
textarea{{width:100%;background:#131314;color:#fff;border:1px solid rgba(255,255,255,.15);border-radius:12px;padding:12px;font:inherit;min-height:92px;resize:vertical}}
button{{margin-top:10px;min-height:44px;background:#2f6fed;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-weight:600;font-size:14px;width:100%;max-width:240px;cursor:pointer}}
button:disabled{{opacity:.5}}
pre{{white-space:pre-wrap;word-break:break-word;background:#131314;border-radius:10px;padding:12px;font-size:13.5px;line-height:1.5;margin:10px 0 0;min-height:52px}}
ul{{margin:8px 0 0;padding-left:18px;font-size:12.5px;line-height:1.6}}
@media(min-width:720px){{.layout{{display:grid;grid-template-columns:1.15fr .85fr;gap:14px;align-items:start}}}}
</style></head><body>
<h2>HAMBAK Android AI <span class="badge">{badge}</span></h2>
<div class="layout">
  <div class="card">
    <strong style="font-size:15px">Direct On-Device Chat (Works Offline)</strong>
    <p style="font-size:12px;color:#9aa0a6;margin:4px 0 10px">Runs strictly on this device via local llama.cpp. Zero OpenAI, Gemini, root, VPS, or laptop dependency.</p>
    <textarea id="p" placeholder="Ask your on-device AI anything..."></textarea>
    <button id="b" onclick="send()">Send to Device AI</button>
    <div id="m" style="font-size:11.5px;color:#8e918f;margin-top:8px"></div>
    <pre id="out">Ready.</pre>
  </div>
  <div>
    <div class="card">
      <div class="grid">
        <div class="stat"><span>Device</span>{html.escape(str(hw.get('device_model') or hw.get('abi') or 'Android Device'))} ({html.escape(str(hw.get('form_factor') or 'device'))})</div>
        <div class="stat"><span>Model</span>{html.escape(str(STATE.active_model or 'None loaded'))}</div>
        <div class="stat"><span>Physical RAM Free</span>{html.escape(str(hw.get('ram_free_gb')))} / {html.escape(str(hw.get('ram_total_gb')))} GB</div>
        <div class="stat"><span>Storage Free</span>{html.escape(str(hw.get('disk_free_gb')))} GB</div>
        <div class="stat"><span>{html.escape(isa_label)}</span>{html.escape(', '.join(hw.get('cpu_features') or ['baseline']))}</div>
        <div class="stat"><span>Power / Thermal</span>{html.escape(bat_str + temp_str)}</div>
        <div class="stat"><span>Compatibility</span>{html.escape(str(compat.get('status') or 'unknown').upper())}</div>
        <div class="stat"><span>Recommended Tier</span>{html.escape(str(hw.get('recommended_models') or 'n/a'))}</div>
      </div>
      <p style="font-size:11.5px;color:#9aa0a6;margin:10px 0 0">Last speed: <strong>{html.escape(str(STATE.last_tok_per_sec or '—'))} tok/s</strong> · Tasks: {STATE.completed_requests} done / {STATE.failed_requests} failed · Studio sync: {html.escape(str(STATE.last_heartbeat or 'local-only'))}</p>
    </div>
    <div class="card"><strong style="font-size:13.5px">Local Models on This Device</strong><ul>{models_html}</ul></div>
  </div>
</div>
<script>
async function send(){{
  const b=document.getElementById('b'),o=document.getElementById('out'),m=document.getElementById('m');
  const prompt=document.getElementById('p').value.trim(); if(!prompt) return;
  b.disabled=true; o.textContent='Thinking on device...'; m.textContent='';
  try{{
    const r=await fetch('/api/local/chat',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{prompt}})}});
    const d=await r.json();
    if(!r.ok) throw new Error(d.error||'Failed');
    o.textContent=d.reply||'(empty reply)';
    m.textContent=d.model+' · '+d.tokens+' tok · '+d.tokens_per_sec+' tok/s · '+d.latency_ms+' ms';
  }}catch(e){{o.textContent='Error: '+e.message;}}finally{{b.disabled=false;}}
}}
</script></body></html>"""
            raw = page.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

    return AndroidStatusHandler


def cmd_run(cfg: Dict[str, Any]) -> None:
    models_dir = Path(cfg["models_dir"])
    STATE.hardware = probe_hardware(models_dir, cfg)
    STATE.models_found = scan_models(models_dir)

    compat = STATE.hardware.get("compatibility") or {}
    if not compat.get("can_install", True):
        print("[UNSUPPORTED] This device does not meet minimum requirements for local llama.cpp:")
        for blk in compat.get("blockers") or []:
            print(f"  - {blk}")
        sys.exit(2)

    if not cfg.get("node_token"):
        print("[INFO] No node_token set — running in OFFLINE LOCAL-ONLY mode (Studio sync disabled).")
        print("       To connect to HAMBAK Private AI Studio, register an Android Local Device and add its hbk_node_ token to config.json.")

    chosen: Optional[Path] = None
    if cfg.get("active_model_file"):
        cand = Path(cfg["active_model_file"])
        if not cand.is_absolute():
            cand = models_dir / cand
        if cand.is_file():
            info = inspect_gguf(cand)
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

    if chosen and cfg.get("auto_start_llama", True):
        start_llama_server(cfg, chosen)
    elif not chosen:
        print(f"[WARN] No standalone .gguf found in {models_dir}. Run: python3 hambak_android_node.py models")

    status_port = int(cfg.get("status_port", 8090))
    httpd = ThreadingHTTPServer(("127.0.0.1", status_port), make_handler(cfg))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    threading.Thread(target=heartbeat_loop, args=(cfg,), daemon=True).start()
    print(f"[ANDROID] Local chat & status ready at http://127.0.0.1:{status_port}")
    if cfg.get("node_token"):
        print(f"[ANDROID] Syncing outbound HTTPS to {cfg['server_url']} (device_class=android_local)")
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
        cmd_probe(cfg, as_json=as_json)
    elif cmd in ("check", "compat", "compatibility"):
        cmd_check(cfg, as_json=as_json)
    elif cmd == "models":
        cmd_models(cfg)
    elif cmd == "download":
        if len(args) < 2:
            print("Usage: python3 hambak_android_node.py download <model_number_or_id>")
            sys.exit(1)
        cmd_download(cfg, args[1])
    elif cmd in ("run", "start"):
        cmd_run(cfg)
    else:
        print(__doc__)
        sys.exit(1)


if __name__ == "__main__":
    main()
