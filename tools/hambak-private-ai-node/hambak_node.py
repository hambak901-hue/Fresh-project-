#!/usr/bin/env python3
"""
HAMBAK Private AI Node — Windows CPU Runtime & Outbound Pull-Queue Connector.
Zero external pip dependencies (Python 3.9+ stdlib only).

Architecture:
- Runs llama.cpp (llama-server.exe) strictly on 127.0.0.1:8089 (CPU-only, NO GPU, NO public inbound port).
- Connects OUTBOUND over HTTPS to https://hambaktech.com.ng/api/node/v1/* using a dedicated node token.
- Serves BOTH your laptop browser AND your Android phone simultaneously through HAMBAK's authenticated queue.
- Hosts a local status dashboard at http://127.0.0.1:8090 showing hardware, model, tok/s, heartbeat, and errors.
"""

from __future__ import annotations

import ctypes
import html
import json
import os
import platform
import shutil
import struct
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

VERSION = "hambak-node-1.1.0"
CONFIG_PATH = Path(__file__).resolve().parent / "config.json"

DEFAULT_CONFIG: Dict[str, Any] = {
    "server_url": "https://hambaktech.com.ng",
    "node_token": "",
    "device_class": "",
    "is_always_on": False,
    "max_concurrent": 1,
    "accepts_tasks": True,
    "llama_server_path": "",
    "models_dir": str(Path(__file__).resolve().parent / "models"),
    "active_model_file": "",
    "llama_host": "127.0.0.1",
    "llama_port": 8089,
    "status_port": 8090,
    "context_size": 2048,
    "cpu_threads": max(1, (os.cpu_count() or 2) - 1),
    "heartbeat_interval_sec": 10,
    "poll_interval_sec": 1.5,
    "max_tokens_default": 512,
    "auto_start_llama": True,
}

FILE_TYPES = {
    0: "F32", 1: "F16", 2: "Q4_0", 3: "Q4_1", 7: "Q8_0", 8: "Q8_1",
    10: "Q2_K", 11: "Q3_K_S", 12: "Q3_K_M", 13: "Q3_K_L",
    14: "Q4_K_S", 15: "Q4_K_M", 16: "Q5_K_S", 17: "Q5_K_M",
    18: "Q6_K", 32: "BF16", 36: "Q5_0", 37: "Q5_1",
}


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
    env_url = os.environ.get("HAMBAK_SERVER_URL")
    env_tok = os.environ.get("HAMBAK_NODE_TOKEN")
    env_cls = os.environ.get("HAMBAK_DEVICE_CLASS")
    env_always = os.environ.get("HAMBAK_IS_ALWAYS_ON")
    env_conc = os.environ.get("HAMBAK_MAX_CONCURRENT")
    env_models = os.environ.get("HAMBAK_MODELS_DIR")
    env_llama = os.environ.get("HAMBAK_LLAMA_SERVER_PATH")
    env_active = os.environ.get("HAMBAK_ACTIVE_MODEL")
    env_ctx = os.environ.get("HAMBAK_CONTEXT_SIZE")
    if env_url:
        cfg["server_url"] = env_url.strip()
    if env_tok:
        cfg["node_token"] = env_tok.strip()
    if env_cls:
        cfg["device_class"] = env_cls.strip().lower()
    if env_always is not None and env_always.strip() != "":
        cfg["is_always_on"] = env_always.strip().lower() in ("1", "true", "yes", "on")
    if env_conc and env_conc.strip().isdigit():
        cfg["max_concurrent"] = max(1, min(32, int(env_conc.strip())))
    if env_models:
        cfg["models_dir"] = env_models.strip()
    if env_llama:
        cfg["llama_server_path"] = env_llama.strip()
    if env_active:
        cfg["active_model_file"] = env_active.strip()
    if env_ctx and env_ctx.strip().isdigit():
        cfg["context_size"] = max(512, min(32768, int(env_ctx.strip())))
    return cfg


def get_windows_memory_gb() -> Tuple[Optional[float], Optional[float]]:
    if platform.system() == "Windows":
        try:
            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]
            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(stat)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                return round(stat.ullTotalPhys / (1024**3), 2), round(stat.ullAvailPhys / (1024**3), 2)
        except Exception:
            pass
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as fh:
            mem_total = mem_avail = None
            for line in fh:
                if line.startswith("MemTotal:"):
                    mem_total = round(int(line.split()[1]) / (1024**2), 2)
                elif line.startswith("MemAvailable:"):
                    mem_avail = round(int(line.split()[1]) / (1024**2), 2)
            return mem_total, mem_avail
    except Exception:
        return None, None


def detect_cpu_features() -> List[str]:
    feats: List[str] = []
    if platform.system() == "Windows":
        try:
            kernel = ctypes.windll.kernel32
            # PF_SSE3_INSTRUCTIONS_AVAILABLE=13, PF_AVX_INSTRUCTIONS_AVAILABLE=39, PF_AVX2_INSTRUCTIONS_AVAILABLE=40
            if kernel.IsProcessorFeaturePresent(13):
                feats.append("SSE3")
            if kernel.IsProcessorFeaturePresent(39):
                feats.append("AVX")
            if kernel.IsProcessorFeaturePresent(40):
                feats.append("AVX2")
        except Exception:
            pass
    else:
        try:
            flags = Path("/proc/cpuinfo").read_text(encoding="utf-8", errors="ignore").lower()
            for name in ("sse4_2", "avx", "avx2", "avx512f"):
                if name in flags:
                    feats.append(name.upper())
        except Exception:
            pass
    return feats


def detect_device_class(cfg: Dict[str, Any]) -> str:
    explicit = str(cfg.get("device_class") or "").strip().lower()
    if explicit in ("always_on_server", "laptop_hp", "laptop_toshiba", "desktop_or_laptop", "android_local"):
        return explicit
    if bool(cfg.get("is_always_on")):
        return "always_on_server"
    prefix = os.environ.get("PREFIX", "").lower()
    if "com.termux" in prefix or os.environ.get("ANDROID_ROOT") or "android" in platform.platform().lower():
        return "android_local"
    host = (platform.node() or "").lower()
    if "toshiba" in host:
        return "laptop_toshiba"
    if "hp" in host or "hewlett" in host:
        return "laptop_hp"
    return "desktop_or_laptop"


def detect_gpu_info() -> Dict[str, Any]:
    smi = shutil.which("nvidia-smi")
    if not smi:
        return {"gpu_name": None, "gpu_vram_total_gb": None, "gpu_vram_free_gb": None}
    try:
        out = subprocess.check_output(
            [smi, "--query-gpu=name,memory.total,memory.free", "--format=csv,noheader,nounits"],
            stderr=subprocess.DEVNULL,
            timeout=4,
        ).decode("utf-8", errors="ignore").strip().splitlines()
        if not out:
            return {"gpu_name": None, "gpu_vram_total_gb": None, "gpu_vram_free_gb": None}
        parts = [p.strip() for p in out[0].split(",")]
        name = parts[0][:120] if parts else None
        total_gb = round(float(parts[1]) / 1024.0, 2) if len(parts) > 1 and parts[1].replace(".", "", 1).isdigit() else None
        free_gb = round(float(parts[2]) / 1024.0, 2) if len(parts) > 2 and parts[2].replace(".", "", 1).isdigit() else None
        return {"gpu_name": name, "gpu_vram_total_gb": total_gb, "gpu_vram_free_gb": free_gb}
    except Exception:
        return {"gpu_name": None, "gpu_vram_total_gb": None, "gpu_vram_free_gb": None}


def detect_cpu_load_pct() -> Optional[float]:
    try:
        if hasattr(os, "getloadavg"):
            load1 = os.getloadavg()[0]
            cores = max(1, os.cpu_count() or 1)
            return round(min(100.0, max(0.0, (load1 / cores) * 100.0)), 1)
    except Exception:
        pass
    return None


def probe_hardware(models_dir: Path, cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    ram_total, ram_free = get_windows_memory_gb()
    disk_free_gb: Optional[float] = None
    storage_total_gb: Optional[float] = None
    try:
        usage = shutil.disk_usage(str(models_dir if models_dir.exists() else Path.cwd()))
        disk_free_gb = round(usage.free / (1024**3), 2)
        storage_total_gb = round(usage.total / (1024**3), 2)
    except Exception:
        pass
    gpu = detect_gpu_info()
    ollama_path = shutil.which("ollama")
    device_class = detect_device_class(cfg or {})
    is_always_on = bool((cfg or {}).get("is_always_on")) or device_class == "always_on_server"
    runtime_label = (
        "llama.cpp_gpu" if gpu.get("gpu_name") else (
            "llama.cpp_arm64" if device_class == "android_local" else "llama.cpp_cpu"
        )
    )
    os_platform = platform.platform()
    if device_class == "android_local" and "android" not in os_platform.lower():
        os_platform = f"Android Termux ({os_platform})"
    return {
        "os": os_platform,
        "os_platform": os_platform,
        "machine": platform.machine(),
        "device_class": device_class,
        "is_always_on": is_always_on,
        "cpu_cores": os.cpu_count() or 1,
        "cpu_features": detect_cpu_features(),
        "cpu_load_pct": detect_cpu_load_pct(),
        "ram_total_gb": ram_total,
        "ram_free_gb": ram_free,
        "disk_free_gb": disk_free_gb,
        "storage_total_gb": storage_total_gb,
        "gpu_name": gpu.get("gpu_name"),
        "gpu_vram_total_gb": gpu.get("gpu_vram_total_gb"),
        "gpu_vram_free_gb": gpu.get("gpu_vram_free_gb"),
        "runtime": runtime_label,
        "ollama_installed": bool(ollama_path),
        "vllm_note": "vLLM is Linux/CUDA-only and not supported on CPU-only Windows PCs.",
    }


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
            ver = struct.unpack("<I", fh.read(4))[0]
            info["gguf_version"] = ver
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
    found: List[Dict[str, Any]] = []
    for p in sorted(models_dir.glob("*.gguf")):
        found.append(inspect_gguf(p))
    return found


def find_llama_server(cfg: Dict[str, Any]) -> Optional[Path]:
    explicit = str(cfg.get("llama_server_path") or "").strip()
    if explicit and Path(explicit).is_file():
        return Path(explicit)
    base = Path(__file__).resolve().parent
    for candidate in (
        base / "bin" / "llama-server.exe",
        base / "llama-server.exe",
        base / "bin" / "llama-server",
        base / "llama-server",
    ):
        if candidate.is_file():
            return candidate
    w = shutil.which("llama-server")
    return Path(w) if w else None


def start_llama_server(cfg: Dict[str, Any], model_path: Path) -> bool:
    exe = find_llama_server(cfg)
    if not exe:
        STATE.last_error = "llama-server.exe not found. Run setup_windows.ps1 first."
        print(f"[ERROR] {STATE.last_error}")
        return False
    stop_llama_server()
    parallel_slots = max(1, min(8, int(cfg.get("max_concurrent", 1))))
    cmd = [
        str(exe),
        "-m", str(model_path),
        "--host", str(cfg["llama_host"]),
        "--port", str(cfg["llama_port"]),
        "-c", str(cfg.get("context_size", 2048)),
        "-t", str(cfg.get("cpu_threads", 2)),
        "--parallel", str(parallel_slots),
    ]
    print(f"[LLAMA] Starting local CPU server: {' '.join(cmd)}")
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        STATE.llama_proc = proc
        STATE.active_model = model_path.name
        # Wait up to 45s for /health
        health_url = f"http://{cfg['llama_host']}:{cfg['llama_port']}/health"
        deadline = time.time() + 45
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
                        print(f"[LLAMA] Ready on {health_url} with model {model_path.name}")
                        return True
            except Exception:
                time.sleep(1.0)
        STATE.last_error = "Timed out waiting for llama-server /health."
        return False
    except Exception as exc:
        STATE.last_error = f"Failed to launch llama-server: {exc}"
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


def api_post(cfg: Dict[str, Any], path: str, payload: Dict[str, Any], timeout: int = 20) -> Optional[Dict[str, Any]]:
    base = str(cfg["server_url"]).rstrip("/")
    token = str(cfg["node_token"]).strip()
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{base}{path}",
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "User-Agent": VERSION,
        },
    )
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


def execute_job(cfg: Dict[str, Any], job: Dict[str, Any]) -> None:
    job_id = str(job["id"])
    messages = job.get("messages") or []
    options = job.get("options") or {}
    max_tokens = int(options.get("max_tokens") or cfg.get("max_tokens_default", 512))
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
                "model": STATE.active_model or "local-gguf",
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
                delta = (
                    ((chunk.get("choices") or [{}])[0].get("delta") or {}).get("content") or ""
                )
                if not delta:
                    continue
                collected += delta
                buffer += delta
                comp_tokens += 1
                now = time.time()
                if len(buffer) >= 48 or (now - last_flush) >= 0.45:
                    elapsed = max(0.05, now - started)
                    tps = round(comp_tokens / elapsed, 2)
                    res = api_post(cfg, f"/api/node/v1/jobs/{job_id}/chunk", {
                        "delta": buffer,
                        "tokens_per_sec": tps,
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
            "model_name": STATE.active_model or "windows-local-gguf",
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
    interval = max(5, int(cfg.get("heartbeat_interval_sec", 10)))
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
        device_class = str(STATE.hardware.get("device_class") or detect_device_class(cfg))
        is_always_on = bool(STATE.hardware.get("is_always_on")) or device_class == "always_on_server"
        accepts_tasks = bool(cfg.get("accepts_tasks", True)) and STATE.llama_running and bool(STATE.active_model)
        payload: Dict[str, Any] = {
            "runtime_version": VERSION,
            "device_class": device_class,
            "is_always_on": is_always_on,
            "accepts_tasks": accepts_tasks,
            "max_concurrent": max(1, min(32, int(cfg.get("max_concurrent", 1)))),
            "os_platform": STATE.hardware.get("os_platform"),
            "storage_total_gb": STATE.hardware.get("storage_total_gb"),
            "cpu_load_pct": STATE.hardware.get("cpu_load_pct"),
            "hardware": STATE.hardware,
            "loaded_models": loaded,
            "local_models": local_models,
            "active_requests": STATE.active_requests,
        }
        if STATE.hardware.get("gpu_name"):
            payload["gpu_name"] = STATE.hardware.get("gpu_name")
            if STATE.hardware.get("gpu_vram_total_gb") is not None:
                payload["gpu_vram_total_gb"] = STATE.hardware.get("gpu_vram_total_gb")
            if STATE.hardware.get("gpu_vram_free_gb") is not None:
                payload["gpu_vram_free_gb"] = STATE.hardware.get("gpu_vram_free_gb")
        res = api_post(cfg, "/api/node/v1/heartbeat", payload, timeout=15)
        if res and res.get("success"):
            STATE.connected = True
            STATE.last_heartbeat = time.strftime("%Y-%m-%d %H:%M:%S")
        else:
            STATE.connected = False
        time.sleep(interval)


def worker_loop(cfg: Dict[str, Any]) -> None:
    poll_sec = max(0.8, float(cfg.get("poll_interval_sec", 1.5)))
    while True:
        if not STATE.llama_running:
            time.sleep(2.0)
            continue
        res = api_post(cfg, "/api/node/v1/jobs/claim", {}, timeout=15)
        job = res.get("job") if isinstance(res, dict) else None
        if job and job.get("id"):
            execute_job(cfg, job)
        else:
            time.sleep(poll_sec)


class StatusHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return

    def do_GET(self) -> None:
        hw = STATE.hardware or {}
        badge = "ONLINE" if STATE.connected else "OFFLINE"
        color = "#10b981" if STATE.connected else "#f59e0b"
        body = f"""<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="5">
<title>HAMBAK Private AI Node</title>
<style>body{{background:#131314;color:#e3e3e3;font-family:system-ui,sans-serif;max-width:720px;margin:32px auto;padding:0 16px}}
.card{{background:#1e1f20;border:1px solid #333;border-radius:14px;padding:18px;margin-bottom:16px}}
.badge{{display:inline-block;padding:4px 10px;border-radius:999px;font-weight:700;font-size:12px;background:{color};color:#111}}
code{{background:#131314;padding:2px 6px;border-radius:6px}}</style></head><body>
<h2>HAMBAK Private AI Node <span class="badge">{badge}</span></h2>
<div class="card">
<p><strong>Runtime:</strong> llama.cpp CPU ({html.escape(VERSION)}) — No GPU, no inbound port required</p>
<p><strong>Active Model:</strong> <code>{html.escape(str(STATE.active_model or 'None loaded'))}</code> ({'running' if STATE.llama_running else 'stopped'})</p>
<p><strong>Last Heartbeat:</strong> {html.escape(str(STATE.last_heartbeat or 'Never'))}</p>
<p><strong>Speed / Requests:</strong> {html.escape(str(STATE.last_tok_per_sec or '—'))} tok/s · active {STATE.active_requests} · completed {STATE.completed_requests} · failed {STATE.failed_requests}</p>
<p><strong>Hardware:</strong> {html.escape(str(hw.get('cpu_cores', '?'))) } cores · AVX/SSE: {html.escape(', '.join(hw.get('cpu_features') or ['unknown']))} · RAM free: {html.escape(str(hw.get('ram_free_gb', '?')))} / {html.escape(str(hw.get('ram_total_gb', '?')))} GB · Disk free: {html.escape(str(hw.get('disk_free_gb', '?')))} GB</p>
<p><strong>Last Error:</strong> {html.escape(str(STATE.last_error or 'None'))}</p>
</div>
<div class="card"><strong>Local GGUF Models:</strong><ul>
{''.join(f"<li><code>{html.escape(m['filename'])}</code> — {m['size_mb']} MB · arch={html.escape(str(m.get('architecture')))} · {'<strong>WARNING: vision projector (mmproj), NOT standalone LLM</strong>' if m.get('is_mmproj') else 'standalone LLM'}</li>" for m in STATE.models_found) or '<li>No .gguf files found in ./models yet.</li>'}
</ul></div></body></html>"""
        raw = body.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def main() -> None:
    cfg = load_config()
    if not cfg.get("node_token"):
        print("[ERROR] Missing node_token in config.json (or HAMBAK_NODE_TOKEN env var).")
        print("Register a 'Windows CPU Pull Node' in Private AI Studio -> Runtime nodes, then paste the one-time hbk_node_ token into config.json.")
        sys.exit(1)

    models_dir = Path(cfg["models_dir"])
    STATE.hardware = probe_hardware(models_dir, cfg)
    STATE.models_found = scan_models(models_dir)

    chosen: Optional[Path] = None
    if cfg.get("active_model_file"):
        cand = Path(cfg["active_model_file"])
        if not cand.is_absolute():
            cand = models_dir / cand
        if cand.is_file():
            info = inspect_gguf(cand)
            if info.get("is_mmproj"):
                print(f"[BLOCKED] {cand.name} is a multimodal vision projector (mmproj), NOT a standalone text LLM!")
                sys.exit(1)
            chosen = cand
    else:
        for m in STATE.models_found:
            if m.get("standalone_llm"):
                chosen = Path(m["path"])
                break

    if chosen and cfg.get("auto_start_llama", True):
        start_llama_server(cfg, chosen)
    elif not chosen:
        print(f"[WARN] No standalone LLM .gguf found in {models_dir}. Copy SmolLM2-135M-Instruct-Q2_K.gguf there first.")

    status_port = int(cfg.get("status_port", 8090))
    httpd = HTTPServer(("127.0.0.1", status_port), StatusHandler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    threading.Thread(target=heartbeat_loop, args=(cfg,), daemon=True).start()
    print(f"[NODE] Status panel ready at http://127.0.0.1:{status_port}")
    print(f"[NODE] Connecting outbound HTTPS to {cfg['server_url']} (no public inbound port required).")
    try:
        worker_loop(cfg)
    except KeyboardInterrupt:
        print("\n[NODE] Shutting down cleanly...")
    finally:
        stop_llama_server()


if __name__ == "__main__":
    main()
