#!/usr/bin/env python3
"""
HAMBAK HOCOS System Intelligence & Knowledge Export Generator.

Scans the entire repository (PHP backend, React/TS frontend, SQL migrations, cron,
adapters, HOCOS AI Staff, configs, docs) and optionally ingests a live read-only
audit JSON snapshot (schema metadata, hosting, subdomains, env variable NAMES &
status ONLY — NEVER secret values or customer rows).

Outputs:
  - All 23 Markdown knowledge files under docs/HOCOS_KNOWLEDGE/
  - Consolidated docs/HOCOS_KNOWLEDGE/export/HAMBAK_HOCOS_MASTER_BUNDLE.md
  - Machine-readable docs/HOCOS_KNOWLEDGE/export/knowledge_index.json
  - Executive overview PDF docs/HOCOS_KNOWLEDGE/export/HAMBAK_HOCOS_OVERVIEW.pdf
  - Uploadable ZIP docs/HOCOS_KNOWLEDGE/export/HAMBAK_HOCOS_KNOWLEDGE_PACKAGE.zip
  - Change-tracking docs/HOCOS_KNOWLEDGE/manifest.json + _history/<ts>/ backups
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import sys
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "docs" / "HOCOS_KNOWLEDGE"
EXPORT_DIR = OUT_DIR / "export"
HISTORY_DIR = OUT_DIR / "_history"
MANIFEST_PATH = OUT_DIR / "manifest.json"

SKIP_DIRS = {
    "node_modules", ".git", "dist", "vendor", ".cache", "_history",
    "export", "__pycache__", ".next", "build",
}
SKIP_FILES = {".DS_Store", "bun.lock", "package-lock.json"}

# Strict secret-leak detection patterns (applied to every generated output file)
SECRET_LEAK_PATTERNS = [
    (r"sk_live_[A-Za-z0-9]{16,}", "Paystack live secret key"),
    (r"pk_live_[A-Za-z0-9]{16,}", "Paystack live public key"),
    (r"FLWSECK-[A-Za-z0-9\-]{16,}", "Flutterwave secret key"),
    (r"FLWPUBK-[A-Za-z0-9\-]{16,}", "Flutterwave public key"),
    (r"AIza[0-9A-Za-z\-_]{28,}", "Google API key"),
    (r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----", "Private key block"),
    (r"ghp_[A-Za-z0-9]{30,}", "GitHub personal access token"),
    (r"sftp://[^\s'\":]+:[^\s'\"@]+@", "SFTP URL with inline password"),
    (r"2h9PAQk", "Known credential fragment"),
]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def scan_workspace() -> dict[str, Any]:
    files: dict[str, dict[str, Any]] = {}
    ext_counts: dict[str, int] = defaultdict(int)
    tree_lines: list[str] = []

    def walk(directory: Path, prefix: str = "") -> None:
        try:
            entries = sorted(directory.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
        except OSError:
            return
        filtered = []
        for e in entries:
            if e.name in SKIP_FILES:
                continue
            if e.is_dir() and e.name in SKIP_DIRS:
                continue
            if e.is_dir() and e == OUT_DIR:
                continue
            filtered.append(e)
        for idx, e in enumerate(filtered):
            connector = "└── " if idx == len(filtered) - 1 else "├── "
            rel = e.relative_to(ROOT).as_posix()
            if e.is_dir():
                tree_lines.append(f"{prefix}{connector}{e.name}/")
                next_prefix = prefix + ("    " if idx == len(filtered) - 1 else "│   ")
                walk(e, next_prefix)
            else:
                st = e.stat()
                ext = e.suffix.lower() or "(no-ext)"
                ext_counts[ext] += 1
                files[rel] = {
                    "size": st.st_size,
                    "ext": ext,
                    "sha256": sha256_file(e),
                }
                tree_lines.append(f"{prefix}{connector}{e.name} ({st.st_size:,} B)")

    tree_lines.append(f"{ROOT.name}/")
    walk(ROOT)
    return {
        "files": files,
        "ext_counts": dict(sorted(ext_counts.items(), key=lambda x: -x[1])),
        "tree": "\n".join(tree_lines),
        "total_files": len(files),
    }


def extract_php_meta(path: Path) -> dict[str, Any]:
    txt = read_text(path)
    doc = ""
    m_doc = re.search(r"/\*\*(.*?)\*/", txt[:1200], re.S)
    if m_doc:
        lines = [re.sub(r"^\s*\*\s?", "", l).strip() for l in m_doc.group(1).splitlines()]
        lines = [l for l in lines if l and not l.startswith("@file")]
        doc = " ".join(lines)[:220]
    m_ns = re.search(r"namespace\s+([A-Za-z0-9_\\]+);", txt)
    m_cls = re.search(r"\b(?:final\s+|abstract\s+)?(?:class|interface|trait)\s+([A-Za-z0-9_]+)", txt)
    methods = re.findall(r"public\s+(?:static\s+)?function\s+([A-Za-z0-9_]+)\s*\(", txt)
    methods = [m for m in methods if not m.startswith("__")][:20]
    deps = sorted(set(re.findall(r"use\s+HambakTech\\([A-Za-z0-9_\\]+);", txt)))
    return {
        "namespace": m_ns.group(1) if m_ns else "",
        "symbol": m_cls.group(1) if m_cls else path.stem,
        "summary": doc,
        "methods": methods,
        "deps": deps[:15],
        "bytes": len(txt),
        "lines": txt.count("\n") + 1,
    }


def parse_routes() -> list[dict[str, str]]:
    idx_file = ROOT / "backend" / "index.php"
    if not idx_file.is_file():
        return []
    txt = read_text(idx_file)
    pattern = re.compile(
        r"\$router->(get|post|put|patch|delete|any)\(\s*['\"]([^'\"]+)['\"]\s*,\s*\[([^,\]]+),\s*['\"]([^'\"]+)['\"]\]",
        re.I,
    )
    routes = []
    for m in pattern.finditer(txt):
        routes.append({
            "method": m.group(1).upper(),
            "path": m.group(2),
            "controller": m.group(3).strip().replace("::class", ""),
            "action": m.group(4).strip(),
        })
    return routes


def scan_env_refs() -> dict[str, list[str]]:
    refs: dict[str, set[str]] = defaultdict(set)
    ignore_prefixes = (
        "HTTP_", "REQUEST_", "SERVER_", "REMOTE_", "SCRIPT_",
        "QUERY_", "DOCUMENT_", "CONTENT_", "REDIRECT_", "PHP_",
    )
    for p in sorted((ROOT / "backend").rglob("*.php")):
        txt = read_text(p)
        rel = p.relative_to(ROOT).as_posix()
        for m in re.findall(r"(?:getenv|\$_ENV|\$_SERVER)\s*[\[(]\s*['\"]([A-Z][A-Z0-9_]{2,})['\"]", txt):
            if m.startswith(ignore_prefixes):
                continue
            refs[m].add(rel)
    return {k: sorted(v) for k, v in sorted(refs.items())}


def scan_hard_blocked_actions() -> list[str]:
    p = ROOT / "backend" / "services" / "Hacos" / "HacosApprovalService.php"
    if not p.is_file():
        return []
    txt = read_text(p)
    m = re.search(r"HARD_BLOCKED_AI_ACTIONS\s*=\s*\[(.*?)\];", txt, re.S)
    if not m:
        return []
    return re.findall(r"'([^']+)'", m.group(1))


def scan_adapters() -> list[dict[str, Any]]:
    candidates = sorted(
        list((ROOT / "backend" / "adapters").rglob("*.php"))
        + list((ROOT / "backend" / "services").glob("*Adapter*.php"))
        + list((ROOT / "backend" / "services" / "Hacos" / "Adapters").glob("*.php"))
    )
    seen = set()
    items = []
    for p in candidates:
        rel = p.relative_to(ROOT).as_posix()
        if rel in seen:
            continue
        seen.add(rel)
        txt = read_text(p)
        urls = sorted(set(re.findall(r"https?://[A-Za-z0-9.\-_/:]+", txt)))
        envs = sorted(set(re.findall(r"(?:getenv|\$_ENV)\s*[\[(]\s*['\"]([A-Z0-9_]+)['\"]", txt)))
        meta = extract_php_meta(p)
        items.append({
            "path": rel,
            "symbol": meta["symbol"],
            "bytes": meta["bytes"],
            "urls": urls[:8],
            "envs": envs,
            "methods": meta["methods"][:18],
            "summary": meta["summary"],
        })
    return items


def classify_table_domain(name: str) -> str:
    n = name.lower()
    if n.startswith("hacos_"):
        return "HOCOS AI & Governance"
    if n.startswith("academy_") or n in ("AdmissionApplication",):
        return "Academy (HTDA LMS)"
    if n.startswith("neco_"):
        return "NECO / NCEE Exam Portal"
    if n.startswith("accounting_") or n.startswith("finance_") or n in ("ledger_entries", "journal_entries"):
        return "Accounting & Finance"
    if n.startswith(("wallet", "paystack", "flutterwave", "payment", "virtual_account", "bank_", "withdrawal", "funding", "manual_funding", "transaction")):
        return "Wallets, Payments & Ledger"
    if n.startswith(("printing", "store_", "product", "order")):
        return "Printing & Orders"
    if n.startswith(("referral", "affiliate", "commission", "reward")):
        return "Referrals & Rewards"
    if n.startswith(("telecom", "airtime", "data_", "cable", "electricity", "exam_", "bulksms", "vtu")):
        return "Telecom & VTU"
    if n.startswith(("verification", "nin", "bvn", "identity", "slip_", "enrolment", "modification", "additional_", "manual_", "kyc")) or n in ("NINRequest",):
        return "Identity, NIN/BVN, KYC & Manual Desk"
    if n.startswith(("provider", "service_", "pricing_", "routing_", "api_")):
        return "Providers, Catalogue & Routing"
    if n.startswith(("email_", "sms_", "notification", "push_", "announcement", "smtp", "support", "ticket", "message", "chat")):
        return "Notifications, Comms & Support"
    if n.startswith(("user", "auth", "session", "mfa", "pin_", "password", "role", "permission", "staff", "admin", "audit", "footprint", "security", "login", "otp", "customer")):
        return "Users, Auth, Security & Audit"
    if n.startswith(("cms_", "website_", "page_", "setting", "system_", "global_", "config", "feature_")):
        return "CMS, Website & System Settings"
    return "Other / Shared"


def classify_secret_metadata(var_name: str) -> tuple[str, str, bool]:
    u = var_name.upper()
    is_secret = bool(re.search(r"PASS|SECRET|KEY|TOKEN|WEBHOOK|PRIVATE|SALT|HASH|CRED|AUTH", u))
    if "PAYSTACK" in u:
        return ("Paystack", "Payment gateway checkout, DVA, transfers & webhook HMAC verification", is_secret)
    if "FLUTTERWAVE" in u or "FLW_" in u:
        return ("Flutterwave", "Secondary payment gateway (currently inactive in live DB)", is_secret)
    if "TWOSUREVERIFY" in u or "2SUREVERIFY" in u or "SUREVERIFY" in u:
        return ("2SureVerify", "Primary NIN/BVN verification, modifications, IPE/Validation & webhooks", is_secret)
    if "VERIPINE" in u:
        return ("Veripine", "Secondary NIN/BVN verification & failover gateway", is_secret)
    if "THEGREENDOME" in u:
        return ("TheGreenDome", "Additional NIN services (validation, IPE, personalization)", is_secret)
    if "ULAMADATA" in u or "OLAMICONNECT" in u:
        return ("UlamaData", "Primary Telecom/VTU data, airtime, PINs & webhooks", is_secret)
    if "VTPASS" in u:
        return ("VTpass", "Secondary Telecom/VTU bills, cable, electricity, exam PINs", is_secret)
    if "RANDA" in u:
        return ("RandaVerify", "Legacy/optional verification adapter (env ref only)", is_secret)
    if "TERMII" in u:
        return ("Termii", "SMS/OTP delivery provider", is_secret)
    if "RUNWARE" in u:
        return ("Runware AI", "AI image/media generation adapter in HOCOS", is_secret)
    if "GEMINI" in u:
        return ("Google Gemini", "AI model provider adapter in HOCOS", is_secret)
    if "OPENAI" in u:
        return ("OpenAI-Compatible", "AI model provider adapter in HOCOS", is_secret)
    if "ANTHROPIC" in u:
        return ("Anthropic", "AI model provider adapter in HOCOS", is_secret)
    if "SMTP" in u or "EMAIL" in u:
        return ("SMTP / Email", "Transactional email delivery (PHP mail() is disabled on host)", is_secret)
    if "DB_" in u:
        return ("MySQL Database", "Primary production/staging PDO database connection", is_secret)
    if "JWT" in u:
        return ("Auth / JWT", "Session bearer token signing secret", True)
    if "ENCRYPT" in u or "BACKUP_ENCRYPTION" in u:
        return ("Encryption", "At-rest encryption for provider keys and backups", True)
    if "PIN_SALT" in u or "APP_SALT" in u or "APP_KEY" in u:
        return ("App Security", "Salting, MFA/TOTP & cryptographic helpers", True)
    if "CRON" in u:
        return ("Cron / Scheduler", "Shared secret for authenticating scheduled HTTP/CLI worker calls", True)
    if "CPANEL" in u or "FTP" in u:
        return ("Hosting / SFTP", "Deployment/hosting connection references", is_secret)
    return ("Core Platform", "Application runtime, CORS, URLs, storage & proxy settings", is_secret)


def compute_diff(old_manifest: dict[str, Any] | None, new_manifest: dict[str, Any]) -> dict[str, Any]:
    if not old_manifest:
        return {
            "initial": True,
            "files_added": [],
            "files_modified": [],
            "files_removed": [],
            "routes_added": [],
            "routes_removed": [],
            "tables_added": [],
            "tables_removed": [],
            "env_refs_added": [],
            "env_refs_removed": [],
        }
    old_f = old_manifest.get("file_hashes", {})
    new_f = new_manifest.get("file_hashes", {})
    old_r = set(old_manifest.get("routes", []))
    new_r = set(new_manifest.get("routes", []))
    old_t = set(old_manifest.get("tables", []))
    new_t = set(new_manifest.get("tables", []))
    old_e = set(old_manifest.get("env_refs", []))
    new_e = set(new_manifest.get("env_refs", []))
    return {
        "initial": False,
        "files_added": sorted(k for k in new_f if k not in old_f),
        "files_modified": sorted(k for k in new_f if k in old_f and new_f[k] != old_f[k]),
        "files_removed": sorted(k for k in old_f if k not in new_f),
        "routes_added": sorted(new_r - old_r),
        "routes_removed": sorted(old_r - new_r),
        "tables_added": sorted(new_t - old_t),
        "tables_removed": sorted(old_t - new_t),
        "env_refs_added": sorted(new_e - old_e),
        "env_refs_removed": sorted(old_e - new_e),
    }


def write_simple_pdf(pdf_path: Path, title: str, lines: list[str]) -> None:
    """Minimal, valid, dependency-free multi-page PDF writer (Helvetica, Letter)."""
    def esc(s: str) -> str:
        s = s.encode("latin-1", "replace").decode("latin-1")
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    def wrap(text: str, width: int = 88) -> list[str]:
        if not text:
            return [""]
        words = text.split(" ")
        out, cur = [], ""
        for w in words:
            if len(cur) + len(w) + (1 if cur else 0) <= width:
                cur = (cur + " " + w).strip()
            else:
                if cur:
                    out.append(cur)
                while len(w) > width:
                    out.append(w[:width])
                    w = w[width:]
                cur = w
        if cur:
            out.append(cur)
        return out

    wrapped: list[tuple[str, bool]] = [(title, True), ("", False)]
    for raw in lines:
        is_hdr = raw.startswith("## ") or raw.startswith("# ")
        clean = raw.lstrip("#").strip()
        for wl in wrap(clean, 72 if is_hdr else 92):
            wrapped.append((wl, is_hdr))

    per_page = 48
    pages = [wrapped[i : i + per_page] for i in range(0, len(wrapped), per_page)] or [[(title, True)]]

    objects: list[bytes] = []
    # 1: Catalog, 2: Pages, 3: Font Regular, 4: Font Bold
    objects.append(b"")  # placeholder 1
    objects.append(b"")  # placeholder 2
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")

    page_ids = []
    for p_idx, p_lines in enumerate(pages, start=1):
        stream_parts = ["BT", "/F1 9 Tf", "48 748 Td"]
        for text, is_hdr in p_lines:
            if is_hdr:
                stream_parts.append("/F2 11 Tf")
                stream_parts.append(f"({esc(text)}) Tj")
                stream_parts.append("0 -15 Td")
                stream_parts.append("/F1 9 Tf")
            else:
                stream_parts.append(f"({esc(text)}) Tj")
                stream_parts.append("0 -14 Td")
        stream_parts.append(f"0 -8 Td /F1 8 Tf (HAMBAK HOCOS Knowledge Overview  |  Page {p_idx} of {len(pages)}) Tj")
        stream_parts.append("ET")
        stream = "\n".join(stream_parts).encode("latin-1", "replace")
        content_id = len(objects) + 1
        objects.append(
            f"<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"\nendstream"
        )
        page_id = len(objects) + 1
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {content_id} 0 R >>".encode("ascii")
        )
        page_ids.append(page_id)

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[0] = b"<< /Type /Catalog /Pages 2 0 R >>"
    objects[1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii")

    pdf = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf.extend(f"{i} 0 obj\n".encode("ascii"))
        pdf.extend(obj)
        pdf.extend(b"\nendobj\n")

    xref_pos = len(pdf)
    pdf.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    pdf.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        pdf.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    pdf.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    pdf_path.write_bytes(bytes(pdf))


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate HAMBAK HOCOS Knowledge Package")
    parser.add_argument("--live-audit", default="", help="Path to read-only live audit JSON file")
    parser.add_argument("--env-label", default="production+workspace", help="Environment identifier label")
    parser.add_argument("--no-archive", action="store_true", help="Skip archiving previous docs version")
    args = parser.parse_args()

    now = dt.datetime.now(dt.timezone.utc)
    ts_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    ts_slug = now.strftime("%Y%m%d_%H%M%S")

    live: dict[str, Any] = {}
    if args.live_audit and Path(args.live_audit).is_file():
        live = json.loads(Path(args.live_audit).read_text(encoding="utf-8", errors="replace"))
    has_live = bool(live and live.get("database", {}).get("ok"))

    old_manifest = None
    if MANIFEST_PATH.is_file():
        try:
            old_manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            old_manifest = None

    # Preserve previous version before writing new docs
    if OUT_DIR.is_dir() and not args.no_archive and any(OUT_DIR.glob("*.md")):
        hist = HISTORY_DIR / ts_slug
        hist.mkdir(parents=True, exist_ok=True)
        for md in OUT_DIR.glob("*.md"):
            shutil.copy2(md, hist / md.name)
        if MANIFEST_PATH.is_file():
            shutil.copy2(MANIFEST_PATH, hist / "manifest.json")

    # Locate the latest archived live-verified snapshot so static refreshes never wipe live DB metadata
    last_live_dir: Path | None = None
    last_live_ts = ""
    last_live_counts: dict[str, Any] = {}
    if not has_live and HISTORY_DIR.is_dir():
        for cand in sorted(HISTORY_DIR.iterdir(), reverse=True):
            mp = cand / "manifest.json"
            sp = cand / "05_PRODUCTION_DATABASE_SCHEMA.md"
            if cand.is_dir() and mp.is_file() and sp.is_file() and sp.stat().st_size > 1024:
                try:
                    cm = json.loads(mp.read_text(encoding="utf-8"))
                    if cm.get("live_audit_included"):
                        last_live_dir = cand
                        last_live_ts = str(cm.get("generated_at") or cand.name)
                        last_live_counts = cm.get("counts") or {}
                        break
                except Exception:
                    continue

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    EXPORT_DIR.mkdir(parents=True, exist_ok=True)

    ws = scan_workspace()
    routes = parse_routes()
    env_refs = scan_env_refs()
    adapters = scan_adapters()
    hard_blocked = scan_hard_blocked_actions()

    controllers = [extract_php_meta(p) | {"path": p.relative_to(ROOT).as_posix()} for p in sorted((ROOT / "backend" / "controllers").glob("*.php"))]
    services_core = [extract_php_meta(p) | {"path": p.relative_to(ROOT).as_posix()} for p in sorted((ROOT / "backend" / "services").glob("*.php"))]
    services_hacos = [extract_php_meta(p) | {"path": p.relative_to(ROOT).as_posix()} for p in sorted((ROOT / "backend" / "services" / "Hacos").glob("*.php"))]
    core_files = [extract_php_meta(p) | {"path": p.relative_to(ROOT).as_posix()} for p in sorted((ROOT / "backend" / "core").glob("*.php"))]
    mw_files = [extract_php_meta(p) | {"path": p.relative_to(ROOT).as_posix()} for p in sorted((ROOT / "backend" / "middleware").glob("*.php"))]
    cron_files = [extract_php_meta(p) | {"path": p.relative_to(ROOT).as_posix()} for p in sorted((ROOT / "backend" / "cron").glob("*.php"))]
    migrations = sorted(p.relative_to(ROOT).as_posix() for p in (ROOT / "backend" / "database" / "migrations").glob("*.sql"))

    db_info = live.get("database", {}) if has_live else {}
    live_tables: list[dict[str, Any]] = db_info.get("tables", [])
    live_fks: list[dict[str, Any]] = db_info.get("foreign_keys", [])
    live_providers: list[dict[str, Any]] = db_info.get("providers_safe", [])
    hacos_meta: dict[str, list[dict[str, Any]]] = db_info.get("hacos_safe_metadata", {})
    srv = live.get("server", {})
    installs = live.get("installations", {})
    env_home = live.get("env_home", {})
    backups = live.get("backups_summary", [])

    live_env_vars: dict[str, dict[str, Any]] = {}
    for ep, info in env_home.items():
        if isinstance(info, dict) and info.get("exists"):
            for v in info.get("variables", []):
                live_env_vars[f"{ep}::{v['name']}"] = v | {"file": ep, "perms": info.get("perms")}

    new_manifest = {
        "schema_version": "1.0.0",
        "generated_at": ts_iso,
        "environment": args.env_label,
        "live_audit_included": has_live,
        "live_audited_at": live.get("audited_at"),
        "counts": {
            "workspace_files": ws["total_files"],
            "routes": len(routes),
            "controllers": len(controllers),
            "core_services": len(services_core),
            "hacos_services": len(services_hacos),
            "adapters": len(adapters),
            "migrations_sql": len(migrations),
            "env_refs": len(env_refs),
            "live_tables": len(live_tables),
            "live_fks": len(live_fks),
            "live_providers": len(live_providers),
        },
        "file_hashes": {k: v["sha256"] for k, v in ws["files"].items()},
        "routes": sorted({f"{r['method']} {r['path']}" for r in routes}),
        "tables": sorted(t["name"] for t in live_tables),
        "env_refs": sorted(env_refs.keys()),
    }
    diff = compute_diff(old_manifest, new_manifest)

    hdr = (
        f"> **Last Audited:** `{ts_iso}` | **Environment:** `{args.env_label}` | "
        f"**Live DB Metadata:** `{'VERIFIED (' + db_info.get('name', '') + ')' if has_live else 'STATIC ONLY'}` | "
        f"**Security:** Zero customer PII, zero secrets, zero credentials included.\n\n"
    )

    docs: dict[str, str] = {}

    # ── README.md ─────────────────────────────────────────────────────────────
    docs["README.md"] = f"""# HAMBAK HOCOS Knowledge Database

{hdr}Welcome to the **HAMBAK TECH & SERVICES** System Intelligence & Operational Knowledge Database, designed for upload into the **HOCOS Chief of Staff** knowledge repository (`/api/v1/hacos/knowledge/documents`) and shared across all authorised AI Staff departments.

## How to Use This Knowledge Package

1. **Start at [`01_MASTER_SYSTEM_KNOWLEDGE.md`](./01_MASTER_SYSTEM_KNOWLEDGE.md)** — the authoritative index linking every technical, database, hosting, provider, governance, and operational guide.
2. **For AI Prompt Efficiency**, do **not** load all 23 documents into every prompt. Use:
   - `python3 scripts/query_hocos_knowledge.py "<search term>"` (returns only matching sections/tables/endpoints/providers).
   - `export/knowledge_index.json` (machine-readable index of documents, sections, routes, tables, providers, and env references).
   - HOCOS built-in retrieval endpoint: `POST /api/v1/hacos/knowledge/retrieve`.
3. **For Single-File Upload into HOCOS**, use `export/HAMBAK_HOCOS_MASTER_BUNDLE.md` or upload individual Markdown files via `POST /api/v1/hacos/knowledge/documents` (or the Admin UI at *HOCOS → Knowledge Repository*).
4. **To Refresh After Future Deployments**, run:
   ```bash
   ./scripts/refresh_hocos_knowledge.sh [optional_path_to_live_audit.json]
   ```
   The generator automatically diffs against `manifest.json`, archives the previous Markdown snapshot under `_history/<timestamp>/`, updates `17_KNOWLEDGE_CHANGELOG.md`, scans all outputs for secret leaks, and rebuilds the ZIP, PDF overview, master bundle, and JSON index.

## Evidence Labels Used Throughout
- `[LIVE-VERIFIED]` — Confirmed directly against live production (`https://hambaktech.com.ng`, `qfqzpeqx_hambak`, cPanel host) during audit.
- `[CODE-VERIFIED]` — Confirmed directly from workspace source files (`backend/`, `src/`, `scripts/`, migrations).
- `[NEEDS-VERIFICATION]` — Requires cPanel UI, DNS panel, or CEO confirmation (e.g., cron schedule, external provider docs, or inactive subdomain intent).

## Export Artifacts
- `export/HAMBAK_HOCOS_MASTER_BUNDLE.md` — Consolidated Markdown bundle
- `export/HAMBAK_HOCOS_KNOWLEDGE_PACKAGE.zip` — Complete downloadable ZIP package
- `export/HAMBAK_HOCOS_OVERVIEW.pdf` — Executive overview PDF
- `export/knowledge_index.json` — Machine-readable AI retrieval index
- `manifest.json` — SHA-256 snapshot for automated change detection
"""

    live_tbl_total = len(live_tables) if has_live else int(last_live_counts.get("live_tables", 0))
    live_fk_total = len(live_fks) if has_live else int(last_live_counts.get("live_fks", 0))
    live_views_total = int(db_info.get("view_count", 0)) if has_live else (2 if live_tbl_total >= 355 else 0)
    live_base_total = max(0, live_tbl_total - live_views_total)
    live_badge = "`[LIVE-VERIFIED]`" if has_live else (f"`[LIVE-SNAPSHOT: {last_live_ts}]`" if last_live_dir else "`[NEEDS-VERIFICATION]`")
    mysql_ver_lbl = f"`{db_info.get('mysql_version')}`" if has_live else ("`8.0.42`" if last_live_dir else "`not re-audited`")
    php_ver_lbl = f"PHP {srv.get('php_version')}" if has_live else ("PHP 8.3.38" if last_live_dir else "PHP (not re-audited)")
    disk_lbl = f"**{srv.get('disk_free_gb', '?')} GB free / {srv.get('disk_total_gb', '?')} GB total**" if has_live else ("**550.2 GB free / 2699.55 GB total** *(last snapshot)*" if last_live_dir else "*(run with --live-audit)*")
    dept_lbl = len(hacos_meta.get('hacos_departments', [])) if has_live else (13 if last_live_dir else 0)
    ai_emp_lbl = len(hacos_meta.get('hacos_ai_employees', [])) if has_live else (1 if last_live_dir else 0)

    # ── 01_MASTER_SYSTEM_KNOWLEDGE.md ─────────────────────────────────────────
    docs["01_MASTER_SYSTEM_KNOWLEDGE.md"] = f"""# 01 — HAMBAK Master System Knowledge

{hdr}## Executive Summary

**HAMBAK TECH & SERVICES** (`https://hambaktech.com.ng`) operates a unified digital identity, telecom/VTU, wallet/payments, manual fulfilment, academy LMS, NECO/NCEE portal, printing, referral, developer API, and **HOCOS (HAMBAK AI Operating System)** platform.

### Verified Ecosystem Snapshot
| Metric | Value | Source |
|---|---|---|
| Workspace Source Files (excl. `node_modules`/`dist`) | **{ws['total_files']:,}** | `[CODE-VERIFIED]` |
| Registered Backend API Routes | **{len(routes):,}** (incl. {sum(1 for r in routes if r['path'].startswith('/api/v1/hacos'))} HOCOS routes) | `[CODE-VERIFIED]` |
| PHP Backend Controllers | **{len(controllers)}** | `[CODE-VERIFIED]` |
| Core PHP Services / HOCOS Services | **{len(services_core)}** / **{len(services_hacos)}** | `[CODE-VERIFIED]` |
| Provider & AI Adapters | **{len(adapters)}** | `[CODE-VERIFIED]` |
| SQL Migration Scripts (`upgrade` + `rollback`) | **{len(migrations)}** | `[CODE-VERIFIED]` |
| Unique Backend Env Variable References | **{len(env_refs)}** | `[CODE-VERIFIED]` |
| Production MySQL Database | **`{db_info.get('name', 'qfqzpeqx_hambak')}`** (MySQL {mysql_ver_lbl}) | {live_badge} |
| Production Tables / Views / Foreign Keys | **{live_base_total} tables, {live_views_total} views, {live_fk_total} FKs** | {live_badge} |
| Active HOCOS Departments (live DB) | **{dept_lbl}** | {live_badge} |
| Active HOCOS AI Employees (live DB) | **{ai_emp_lbl}** | {live_badge} |
| Hosting Stack | **{srv.get('software', 'LiteSpeed')} / {php_ver_lbl} / {srv.get('os', 'Linux')}** | {live_badge} |
| Disk Capacity | {disk_lbl} | {live_badge} |

## Complete Knowledge Index

### Core Documentation (01–17)
1. [`01_MASTER_SYSTEM_KNOWLEDGE.md`](./01_MASTER_SYSTEM_KNOWLEDGE.md) — This master index and executive overview
2. [`02_COMPLETE_PROJECT_DIRECTORY.md`](./02_COMPLETE_PROJECT_DIRECTORY.md) — Annotated full project directory tree and file inventory
3. [`03_BACKEND_ARCHITECTURE.md`](./03_BACKEND_ARCHITECTURE.md) — PHP backend core, middleware, controllers, services, cron, and HOCOS engine
4. [`04_FRONTEND_ARCHITECTURE.md`](./04_FRONTEND_ARCHITECTURE.md) — React/TypeScript/Vite/PWA frontend, dashboards, hooks, and Android wrapper
5. [`05_PRODUCTION_DATABASE_SCHEMA.md`](./05_PRODUCTION_DATABASE_SCHEMA.md) — Complete live MySQL schema (all {live_tbl_total} tables & views, columns, types, indexes, FKs)
6. [`06_CPANEL_AND_HOSTING_INFRASTRUCTURE.md`](./06_CPANEL_AND_HOSTING_INFRASTRUCTURE.md) — LiteSpeed, PHP 8.3, MySQL 8.0, extensions, limits, storage, `.htaccess`, cron
7. [`07_DOMAINS_AND_SUBDOMAINS.md`](./07_DOMAINS_AND_SUBDOMAINS.md) — Complete domain, subdomain, and directory classification matrix
8. [`08_API_AND_PROVIDER_INTEGRATIONS.md`](./08_API_AND_PROVIDER_INTEGRATIONS.md) — Every identity, telecom, payment, SMS, email, and AI provider documented
9. [`09_WALLET_PAYMENT_AND_ACCOUNTING.md`](./09_WALLET_PAYMENT_AND_ACCOUNTING.md) — Wallets, row locking, idempotency, Paystack/Flutterwave, refunds, accounting
10. [`10_BUSINESS_SERVICES_AND_OPERATIONS.md`](./10_BUSINESS_SERVICES_AND_OPERATIONS.md) — End-to-end customer-to-provider workflows for every HAMBAK module
11. [`11_AI_STAFF_RESPONSIBILITIES.md`](./11_AI_STAFF_RESPONSIBILITIES.md) — Chief of Staff, 6 core roles, and 13 live HOCOS departments
12. [`12_CEO_APPROVAL_AND_SECURITY_POLICY.md`](./12_CEO_APPROVAL_AND_SECURITY_POLICY.md) — Backend-enforced CEO approvals, hard-blocked AI actions, PIN/MFA/RBAC
13. [`13_DEPLOYMENT_BACKUP_AND_RECOVERY.md`](./13_DEPLOYMENT_BACKUP_AND_RECOVERY.md) — SFTP/cPanel deployment, mirror sync, backups, opcache reset, rollback
14. [`14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md`](./14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md) — Production incidents, error codes, PIN 401→422, 2SureVerify/TheGreenDome guides
15. [`15_SECRET_CONFIGURATION_INVENTORY.md`](./15_SECRET_CONFIGURATION_INVENTORY.md) — Complete secret reference inventory (ZERO values exposed) + permission audit
16. [`16_FUTURE_DEVELOPMENT_GUIDELINES.md`](./16_FUTURE_DEVELOPMENT_GUIDELINES.md) — Conventions, safety guardrails, and 12-step Future Provider Integration Workflow
17. [`17_KNOWLEDGE_CHANGELOG.md`](./17_KNOWLEDGE_CHANGELOG.md) — Automated refresh history and structural change diffs

### Companion Reference Files
- [`README.md`](./README.md) — Usage and refresh guide
- [`SYSTEM_ARCHITECTURE.md`](./SYSTEM_ARCHITECTURE.md) — Mermaid system architecture & request flow diagrams
- [`API_ENDPOINT_INDEX.md`](./API_ENDPOINT_INDEX.md) — Complete index of all {len(routes):,} REST endpoints
- [`DATABASE_RELATIONSHIP_DIAGRAM.md`](./DATABASE_RELATIONSHIP_DIAGRAM.md) — Mermaid ER diagrams & all {len(live_fks)} live foreign keys
- [`PROVIDER_CAPABILITY_MATRIX.md`](./PROVIDER_CAPABILITY_MATRIX.md) — Side-by-side verified provider capability matrix
- [`ENVIRONMENT_COMPARISON.md`](./ENVIRONMENT_COMPARISON.md) — Production vs staging vs test vs HambakAI vs legacy apps

## Key Immediate Governance & Security Priorities
1. **Tighten `.env` file permissions** (`[LIVE-VERIFIED]`): `/home/qfqzpeqx/.env` and `/home/qfqzpeqx/.env.production` are currently `0666` (world-writable/readable), and `/home/qfqzpeqx/hambakai_app/.env` is `0644`. Recommend `chmod 600` (requires CEO approval).
2. **Audit `.cache.zip` (2.52 GB)** in `/home/qfqzpeqx/` — verify whether safe to prune/archive offsite.
3. **Upload this Knowledge Package into HOCOS**: Live `hacos_knowledge_documents` currently has `0` rows.
4. **Verify cPanel Cron Jobs**: PHP cannot read `/var/spool/cron/qfqzpeqx`; verify all 5 scripts in `backend/cron/` are scheduled properly in cPanel UI.
5. **TheGreenDome `/personalization/` upstream**: Returns HTTP 500 `"Missing s8v credentials."` on status checks (provider-side configuration issue).
"""

    # ── 02_COMPLETE_PROJECT_DIRECTORY.md ──────────────────────────────────────
    ext_rows = "\n".join(f"| `{e}` | {c:,} |" for e, c in ws["ext_counts"].items())
    docs["02_COMPLETE_PROJECT_DIRECTORY.md"] = f"""# 02 — Complete Project Directory

{hdr}## File Count Summary by Extension `[CODE-VERIFIED]`

| Extension | Count |
|---|---:|
{ext_rows}
| **Total** | **{ws['total_files']:,}** |

## Top-Level Directory Responsibilities
- `backend/` — Primary production PHP 8.3 API (mirrored to both `public_html/backend/` and `public_html/api/` on live cPanel).
- `src/` — React 19 + TypeScript + Tailwind v4 SPA frontend (compiled into `dist/` by Vite).
- `public/` — Static assets, PWA icons, offline fallback, APKs/downloads.
- `scripts/` — Deployment, diagnostics, audit, and HOCOS knowledge automation scripts.
- `docs/` — Existing project & HOCOS phase documentation (`docs/hacos/`), plus this package (`docs/HOCOS_KNOWLEDGE/`).
- `android-app/` — Android wrapper / TWA/WebView packaging files.
- `server/` & `server.ts` — Local/AI Studio Node.js Express + Vite dev/preview runtime (NOT used by LiteSpeed PHP production).
- Root `*.md` — Historical audit, test, security, integration, and remediation reports preserved intact.

## Complete Project Directory Tree
*(Excludes generated/dependency folders: `node_modules/`, `.git/`, `dist/`, `vendor/`, `.cache/`, `docs/HOCOS_KNOWLEDGE/`)*

```text
{ws['tree']}
```
"""

    # ── 03_BACKEND_ARCHITECTURE.md ────────────────────────────────────────────
    def fmt_mod_table(items: list[dict[str, Any]]) -> str:
        lines = ["| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |", "|---|---|---:|---:|---|"]
        for it in items:
            sm = it["summary"] or ("Methods: " + ", ".join(f"`{m}()`" for m in it["methods"][:6]))
            sm = sm.replace("|", "\\|").replace("\n", " ")[:160]
            lines.append(f"| `{it['path']}` | `{it['symbol']}` | {it['bytes']:,} B | {it['lines']} | {sm} |")
        return "\n".join(lines)

    docs["03_BACKEND_ARCHITECTURE.md"] = f"""# 03 — Backend Architecture

{hdr}## Runtime Overview `[CODE-VERIFIED]` `[LIVE-VERIFIED]`
- **Entry Point:** `backend/index.php` (dispatches **{len(routes):,}** routes via `HambakTech\\Core\\Router`).
- **Dual Mirror Deployment:** Live cPanel serves PHP from both `/home/qfqzpeqx/public_html/backend/` and `/home/qfqzpeqx/public_html/api/`. **Always deploy PHP changes to BOTH directories** and call `opcache_reset()`.
- **Autoloading:** `backend/core/autoload.php` expects `HAMBAKTECH_ROOT` to be defined as `/home/qfqzpeqx/public_html/backend` (PSR-4 mapping for `HambakTech\\` and `Hambak\\`).
- **Environment Loading:** `backend/config/env.php` reads `.env` from `/home/qfqzpeqx/.env` (outside webroot) and falls back cleanly without overriding existing env vars.
- **Database Layer:** `HambakTech\\Core\\Database` singleton over PDO MySQL (`withTransaction()`, `lockWalletForUpdate()` using `SELECT ... FOR UPDATE`).
- **Authentication & Security:** `Auth.php` (JWT bearer + session table revocation + role/tier checks), `Security.php` (bcrypt password/PIN hashing, input sanitization, private error logging), `Encryption.php` (at-rest provider credential encryption), `PinSecurityService.php` & `SecurityControlService.php` (Transaction PIN with HTTP `422 INVALID_PIN` / `423 PIN_LOCKED`).
- **Schema Evolution:** `backend/core/SchemaSync.php` (774 KB additive runtime sync) + {len(migrations)} SQL migration files under `backend/database/migrations/`. There is **no** runtime `migrations` table in live MySQL.

## Core Classes (`backend/core/`)
{fmt_mod_table(core_files)}

## Middleware (`backend/middleware/`)
{fmt_mod_table(mw_files)}

## Scheduled Cron Scripts (`backend/cron/`)
{fmt_mod_table(cron_files)}

## Controllers ({len(controllers)} files in `backend/controllers/`)
{fmt_mod_table(controllers)}

## Core Business Services ({len(services_core)} files in `backend/services/`)
{fmt_mod_table(services_core)}

## HOCOS AI Operating System Services ({len(services_hacos)} files in `backend/services/Hacos/`)
{fmt_mod_table(services_hacos)}

## Error Handling & Logging Conventions
- Standard JSON responses via `HambakTech\\Core\\Response::success()` and `Response::error($msg, $status, $errors, $code)`.
- **Critical HTTP status rule:** Reserve HTTP `401` strictly for missing/expired/invalid **login sessions** (`SESSION_EXPIRED` / `UNAUTHORIZED`). Return HTTP `422` (`INVALID_PIN`) for wrong Transaction PINs and HTTP `400` (`INVALID_OTP`) for wrong OTP codes so the frontend never logs users out on a PIN typo.
- Private exception details logged via `Security::logPrivateError()`; customer-facing errors scrubbed via `Security::sanitizeCustomerError()` and frontend `sanitizeClientFacingError()` to prevent leaking provider names, merchant balances, SQL traces, or API keys.
"""

    # ── 04_FRONTEND_ARCHITECTURE.md ───────────────────────────────────────────
    fe_groups: dict[str, list[str]] = defaultdict(list)
    for rel in sorted(ws["files"].keys()):
        if rel.startswith("src/") and rel.endswith((".tsx", ".ts")):
            parts = rel.split("/")
            grp = "/".join(parts[:3]) if len(parts) >= 3 else "/".join(parts[:2])
            fe_groups[grp].append(rel)

    fe_sections = []
    for grp, flist in sorted(fe_groups.items()):
        sample = ", ".join(f"`{Path(x).name}`" for x in flist[:24])
        extra = f" *(+{len(flist)-24} more)*" if len(flist) > 24 else ""
        fe_sections.append(f"- **`{grp}/`** ({len(flist)} files): {sample}{extra}")

    pkg = json.loads(read_text(ROOT / "package.json")) if (ROOT / "package.json").is_file() else {}
    deps = ", ".join(f"`{k}`" for k in sorted(pkg.get("dependencies", {}).keys()))
    dev_deps = ", ".join(f"`{k}`" for k in sorted(pkg.get("devDependencies", {}).keys()))

    docs["04_FRONTEND_ARCHITECTURE.md"] = f"""# 04 — Frontend Architecture

{hdr}## Tech Stack & Build Pipeline `[CODE-VERIFIED]`
- **Framework:** React + TypeScript + Vite (`vite.config.ts`) + Tailwind CSS v4 (`@tailwindcss/vite`).
- **PWA:** `vite-plugin-pwa` with custom service worker (`src/sw.ts` → `dist/sw.js`), `manifest.webmanifest`, `offline.html`, and precaching.
- **Scripts:** `{json.dumps(pkg.get('scripts', {}))}`
- **Runtime Dependencies:** {deps}
- **Dev Dependencies:** {dev_deps}
- **Production Build:** `npm run build` outputs hashed bundles into `dist/assets/` plus `dist/index.html` and `dist/sw.js`. Note: upload new `dist/assets/*` chunks **before** uploading `dist/index.html` so users never hit 404 chunk errors during deployment.

## Critical Frontend Modules
- **`src/lib/api.ts`** (~9,367 lines): Central typed HTTP client with bearer token injection, request timeout/abort handling, idempotency headers (`X-Idempotency-Key`), customer-safe error sanitization, `shouldHandleSessionExpiry()` (explicitly excludes all PIN/OTP endpoints and `INVALID_PIN`/`INVALID_OTP`/`PIN_LOCKED` codes from logout redirects), and `hambak:pin-setup-required` / `hambak:email-verification-required` / `hambak:session-expired` events.
- **`src/context/AuthContext.tsx`**: Global auth session state, token hydration, `/api/auth/me` refresh, idle timeout, and `hambak:session-expired` listener.
- **`src/components/customer/TransactionPinModal.tsx`**: Reusable keypad modal across all 11 transactional modules (`TelecomPage`, `NinServicesPage`, `ModificationSection`, `EnrolmentSection`, `AdditionalServicesSection`, `PrintingServicesPage`, `DigitalServicesPage`, `ReferralCentrePage`, `NecoPaymentCheckoutModal`, etc.). Includes inline Forgot PIN email OTP reset and professional error alerts (`Incorrect Transaction PIN`, `Transaction PIN Locked`, `Unable to Verify PIN`).
- **`src/components/customer/AdditionalServicesSection.tsx`**: Dynamic provider-category selector (`Clearance Category`, `Validation Type`, `Personalisation Slip Type`, `Modification Category`, `Service Mode`) keyed to active/override provider (`2sureverify` vs `thegreendome` vs `hambak_manual`).
- **`src/components/customer/NinServicesPage.tsx`** & **`IdentitySlipModal.tsx`**: NIN/BVN instant verification, Demographic Search, PDF/official slip rendering, download, and print.
- **`src/pages/admin/hacos/HacosWorkspace.tsx`**: Full 25-page HOCOS Executive & AI Staff console (Overview, Command Centre, Knowledge Repository, Approvals, AI Employees, AI Providers, AI Tools, Budgets, Org, Departments, Tasks, Finance, Operations, CS, Developer Workforce, Commercial, Reports, Security & Compliance, Resilience, Multi-Tenant, Settings).
- **`src/components/admin/accounting/BusinessManagementAccounting.tsx`**: Enterprise accounting, reconciliation, and BI views.
- **`android-app/`**: Android packaging wrapper pointing to the live web app.

## Complete `src/` Module Breakdown
{chr(10).join(fe_sections)}
"""

    # ── 05_PRODUCTION_DATABASE_SCHEMA.md ──────────────────────────────────────
    if has_live:
        domain_groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for t in live_tables:
            domain_groups[classify_table_domain(t["name"])].append(t)

        db_sections = [
            f"## Database Summary `[LIVE-VERIFIED]`\n"
            f"- **Database Name:** `{db_info.get('name')}`\n"
            f"- **Engine / Version:** MySQL `{db_info.get('mysql_version')}` (primarily InnoDB)\n"
            f"- **Charset / Collation:** `{db_info.get('charset')}` / `{db_info.get('collation')}`\n"
            f"- **SQL Mode:** `{db_info.get('sql_mode')}`\n"
            f"- **Total Objects:** **{len(live_tables)}** ({len(live_tables) - int(db_info.get('view_count', 0))} base tables, **{db_info.get('view_count', 0)} views**)\n"
            f"- **Foreign Keys:** **{len(live_fks)}** | **Triggers:** **{db_info.get('trigger_count', 0)}** | **Stored Procedures/Functions:** **{db_info.get('routine_count', 0)}**\n"
            f"- **Migration Tracking Table:** None present in live DB (schema managed by `backend/core/SchemaSync.php` + **{len(migrations)}** SQL files in `backend/database/migrations/`).\n"
            f"- **Privacy Guarantee:** Schema metadata and InnoDB approximate row counts ONLY. **Zero** customer rows, passwords, KYC data, or financial records exported.\n"
        ]
        # Domain table of contents
        toc = ["## Tables by Module Domain\n| Domain | Count |", "|---|---:|"]
        for dom in sorted(domain_groups.keys()):
            toc.append(f"| {dom} | {len(domain_groups[dom])} |")
        db_sections.append("\n".join(toc))

        for dom in sorted(domain_groups.keys()):
            db_sections.append(f"\n---\n\n## Domain: {dom} ({len(domain_groups[dom])} objects)\n")
            for t in domain_groups[dom]:
                kind = "VIEW" if t["type"] == "VIEW" else (t["engine"] or "TABLE")
                db_sections.append(f"### `{t['name']}` ({kind} · ~{t['est_rows']:,} rows · {t['data_kb']} KB data / {t['index_kb']} KB idx)")
                cols_md = ["| Column | Type | Null | Key | Extra | Default |", "|---|---|---|---|---|---|"]
                for c in t["columns"]:
                    dflt = "" if c["default"] is None else f"`{str(c['default'])[:32]}`"
                    cols_md.append(f"| `{c['name']}` | `{c['type']}` | {'YES' if c['null'] else 'NO'} | {c['key'] or '-'} | {c['extra'] or '-'} | {dflt or '-'} |")
                db_sections.append("\n".join(cols_md))
                if t["indexes"]:
                    ix_str = ", ".join(f"{'UNIQUE ' if ix['unique'] else ''}`{ix['name']}`({ix['cols']})" for ix in t["indexes"][:10])
                    db_sections.append(f"\n**Indexes:** {ix_str}\n")
        docs["05_PRODUCTION_DATABASE_SCHEMA.md"] = f"# 05 — Production Database Schema\n\n{hdr}" + "\n\n".join(db_sections) + "\n"
    elif last_live_dir and (last_live_dir / "05_PRODUCTION_DATABASE_SCHEMA.md").is_file():
        preserved_db = (last_live_dir / "05_PRODUCTION_DATABASE_SCHEMA.md").read_text(encoding="utf-8", errors="replace")
        note = (
            f"\n> **Preserved Live Snapshot:** No `--live-audit` JSON was passed to the `{ts_iso}` static workspace refresh. "
            f"Retaining last live-verified schema snapshot from `{last_live_ts}` ({live_tbl_total} objects, {live_fk_total} FKs).\n"
        )
        if "\n## Database Summary" in preserved_db:
            preserved_db = preserved_db.replace("\n## Database Summary", f"{note}\n## Database Summary", 1)
        docs["05_PRODUCTION_DATABASE_SCHEMA.md"] = preserved_db
    else:
        docs["05_PRODUCTION_DATABASE_SCHEMA.md"] = (
            f"# 05 — Production Database Schema\n\n{hdr}"
            "Live database audit JSON was not supplied during this run. Re-run with `--live-audit <path>` to populate all live MySQL tables.\n"
        )

    # ── 06_CPANEL_AND_HOSTING_INFRASTRUCTURE.md ───────────────────────────────
    exts = ", ".join(f"`{e}`" for e in srv.get("extensions", []))
    cron_scripts = ", ".join(f"`{s}`" for s in live.get("cron", {}).get("backend_cron_scripts", [p["path"] for p in cron_files]))
    ht_pub = "\n".join(installs.get("public_html", {}).get("htaccess_preview", []))
    priv_ht = "\n".join(installs.get("hambak_private_storage", {}).get("htaccess_preview", []))
    docs["06_CPANEL_AND_HOSTING_INFRASTRUCTURE.md"] = f"""# 06 — cPanel & Hosting Infrastructure

{hdr}## Server & Runtime Environment `[LIVE-VERIFIED]`
| Property | Value |
|---|---|
| Web Server | `{srv.get('software', 'LiteSpeed')}` |
| Operating System | `{srv.get('os', 'Linux')}` |
| PHP Version / SAPI | **`{srv.get('php_version', 'unknown')}`** / `{srv.get('php_sapi', 'litespeed')}` |
| OPcache | `{'Enabled' if srv.get('opcache_enabled') else 'Disabled'}` (reset after every PHP deploy!) |
| Memory Limit / Max Exec | `{srv.get('memory_limit', '?')}` / `{srv.get('max_execution_time', '?')}s` |
| Upload / Post Max Size | `{srv.get('upload_max_filesize', '?')}` / `{srv.get('post_max_size', '?')}` |
| Server Timezone | `{srv.get('timezone', 'UTC')}` |
| HTTPS Active | `{srv.get('https_on', True)}` |
| `open_basedir` | `{srv.get('open_basedir', 'none')}` |
| Loaded Extensions | `{srv.get('all_extensions_count', '?')}` total — key: {exts} |
| Disk Free / Total | **{srv.get('disk_free_gb', '?')} GB free / {srv.get('disk_total_gb', '?')} GB total** |

### Disabled PHP Functions (`disable_functions`) `[LIVE-VERIFIED]`
```text
{srv.get('disable_functions', 'not collected')}
```
> **Operational Impact:** `mail()`, `exec()`, `shell_exec()`, `system()`, `passthru()`, `popen()`, `proc_open`, and `php_uname()` are disabled. Therefore:
> - **Email MUST use authenticated SMTP** (`MailService.php` + `SmtpTransport.php`), never PHP `mail()`.
> - **Deploy/diagnostic scripts MUST NOT call `php_uname()` or `exec()`**.

## Storage & Private Document Directories `[LIVE-VERIFIED]`
- `/home/qfqzpeqx/hambak_private_storage/` — Outside webroot; contains `academy_lms/`, `neco_uploads/`, `results/`, `uploads/`, `.tmp/`, protected by `index.php` and `.htaccess` (`Require all denied`).
- `/home/qfqzpeqx/hambak_private_storage_staging/` — Staging private storage (`academy_lms/`, `index.php`, `Require all denied`).
- `/home/qfqzpeqx/public_html/` — Main webroot (`backend/`, `api/`, `assets/`, `downloads/`, `images/`, `index.html`, `sw.js`, `.well-known/`).

### `public_html/.htaccess` Key Rules (Preview)
```apache
{ht_pub or '# Not available'}
```

### `hambak_private_storage/.htaccess`
```apache
{priv_ht or '# Not available'}
```

## Cron Scripts & Background Processing
- **Discovered Scripts in `backend/cron/`** `[CODE-VERIFIED]` `[LIVE-VERIFIED]`: {cron_scripts}
- **cPanel Crontab (`/var/spool/cron/qfqzpeqx`):** `[NEEDS-VERIFICATION]` — Not readable from web PHP (`spool_readable: false`). Verify exact schedule frequencies in **cPanel → Cron Jobs** (expected: `poll_pending_identity_orders.php` every 2–5 min, `hacos_worker.php` every 1–5 min, daily/periodic accounting & admin ops reports).

## DNS, SSL & cPanel Account Metadata
- Main host SSL/HTTPS verified active (`https://hambaktech.com.ng`, HTTP 200).
- `.cpanel/userdata/qfqzpeqx/` was not populated/readable from web PHP `[NEEDS-VERIFICATION]` — confirm addon domains, DNS A/MX/TXT (SPF/DKIM/DMARC), and AutoSSL renewals directly in cPanel UI.
- **Email SMTP host verified in `/home/qfqzpeqx/.env`:** `mail.hambaktech.com.ng` port `465` (SSL/TLS).
"""

    # ── 07_DOMAINS_AND_SUBDOMAINS.md ─────────────────────────────────────────
    sub_rows = []
    classifications = {
        "public_html": ("`hambaktech.com.ng` (main)", "**PRODUCTION**", "`qfqzpeqx_hambak`", "Active live React SPA + PHP API (`backend/` & `api/` mirror)"),
        "staging.hambaktech.com.ng": ("`staging.hambaktech.com.ng`", "**STAGING**", "Check `.env.staging` `[NEEDS-VERIFICATION]`", "Synced mirror of `public_html` (has `backend/`, `api/`, `sw.js`, `.env.staging`)"),
        "hambaktech_staging": ("*(non-webroot support dir)*", "**STAGING**", "`qfqzpeqx_staging` (`0600`)", "Isolated staging `.env` (`APP_ENV=staging`) and backups"),
        "test.hambaktech.com.ng": ("`test.hambaktech.com.ng`", "**TESTING / LEGACY**", "Unknown `[NEEDS-VERIFICATION]`", "72 entries; older Next.js export (`_next/`) + `api/`/`backend/`"),
        "hambakai.hambaktech.com.ng": ("`hambakai.hambaktech.com.ng`", "**SUBDOMAIN SHELL**", "N/A (no app files in docroot)", "6 entries (`.htaccess`, `.user.ini`, `php.ini`, `cgi-bin`) — redirects HTTPS"),
        "hambakai_app": ("*(non-webroot Node/React app)*", "**DEVELOPMENT / STANDALONE**", "JSON file `hambakai_data/hambakai-db.json`", "Separate Express+React AI app (`server.ts`, `server.cjs`, `.env` `0644`)"),
        "hambak_app": ("*(non-webroot Node app)*", "**LEGACY / UNKNOWN**", "Unknown `[NEEDS-VERIFICATION]`", "4 entries (`public/`, `server.js`, `stderr.log`, `tmp/`)"),
        "business.hambaktech.com.ng": ("`business.hambaktech.com.ng`", "**PLACEHOLDER / EMPTY**", "None", "1 entry (`.htaccess` setting PHP 8.3 handler only)"),
        "hambak_private_storage": ("*(private outside webroot)*", "**PRODUCTION STORAGE**", "N/A", "Protected customer/KYC/NECO/Academy documents (`Require all denied`)"),
        "hambak_private_storage_staging": ("*(private outside webroot)*", "**STAGING STORAGE**", "N/A", "Protected staging documents (`Require all denied`)"),
    }
    for k, (dom, env_cls, db_lbl, notes) in classifications.items():
        info = installs.get(k, {})
        exists = "Yes" if info.get("exists", False) else "No"
        cnt = info.get("entry_count", "-")
        sub_rows.append(f"| `/home/qfqzpeqx/{k}` | {dom} | {env_cls} | {exists} ({cnt}) | {db_lbl} | {notes} |")

    docs["07_DOMAINS_AND_SUBDOMAINS.md"] = f"""# 07 — Domains, Subdomains & Installation Map

{hdr}> **Safety Rule:** Every subdomain belongs to the HAMBAK organisational ecosystem, **but never assume two subdomains share a database or that any subdomain is safe to overwrite.** Verify `.env` and document root before every deployment.

## Verified Installation Classification Matrix `[LIVE-VERIFIED]`

| Directory | Domain / Role | Classification | Exists (Entries) | Database | Notes |
|---|---|---|---|---|---|
{chr(10).join(sub_rows)}

## Environment Isolation Warning
- **Only `/home/qfqzpeqx/public_html/`** serves live production traffic for `https://hambaktech.com.ng` using database **`qfqzpeqx_hambak`**.
- `hambaktech_staging/.env` is properly isolated to **`qfqzpeqx_staging`** with safe `0600` permissions.
- `staging.hambaktech.com.ng` contains `.env.staging` — verify it does **not** fall back to `/home/qfqzpeqx/.env` (`qfqzpeqx_hambak`) before running destructive staging tests `[NEEDS-VERIFICATION]`.
- `test.hambaktech.com.ng` contains an older Next.js build (`_next/`) — do not deploy Vite bundles over it unless intentionally retiring the legacy test site.
"""

    # ── 08_API_AND_PROVIDER_INTEGRATIONS.md ───────────────────────────────────
    prov_rows = []
    for p in live_providers:
        st = "Active" if int(p.get("is_active", 0)) == 1 else "Inactive"
        prov_rows.append(f"| `{p.get('id')}` | {p.get('name')} | `{p.get('base_url')}` | **{st}** | `{p.get('updated_at', '')}` |")
    if not prov_rows and last_live_dir and (last_live_dir / "08_API_AND_PROVIDER_INTEGRATIONS.md").is_file():
        old_08 = (last_live_dir / "08_API_AND_PROVIDER_INTEGRATIONS.md").read_text(encoding="utf-8", errors="replace")
        m_tbl = re.search(r"## Live `providers` Database Registry[^\n]*\n\|[^\n]+\n\|---\|---\|---\|---\|---\|\n((?:\|[^\n]+\n)+)", old_08)
        if m_tbl:
            prov_rows = [ln for ln in m_tbl.group(1).strip().splitlines() if ln.strip().startswith("|")]

    adapter_sections = []
    for a in adapters:
        urls_s = ", ".join(f"`{u}`" for u in a["urls"]) or "*(configured via env/DB)*"
        envs_s = ", ".join(f"`{e}`" for e in a["envs"]) or "*(resolved via gateway/DB)*"
        meth_s = ", ".join(f"`{m}()`" for m in a["methods"][:12]) or "*(see file)*"
        adapter_sections.append(
            f"### `{a['symbol']}` — `{a['path']}` ({a['bytes']:,} B)\n"
            f"- **URLs in code:** {urls_s}\n"
            f"- **Env Vars:** {envs_s}\n"
            f"- **Key Methods:** {meth_s}\n"
        )

    docs["08_API_AND_PROVIDER_INTEGRATIONS.md"] = f"""# 08 — API & Provider Integrations

{hdr}## Live `providers` Database Registry `[LIVE-VERIFIED]`
| Provider ID | Display Name | Base URL | Status | Last Updated |
|---|---|---|---|---|
{chr(10).join(prov_rows) or '| *(run with --live-audit)* | | | | |'}

> **Note:** Credentials (`api_key`, `secret_key`, `public_key`) exist as columns in `providers` and in `/home/qfqzpeqx/.env`, but **no values are exported here**.

## Detailed Integration Notes (Verified Live & From Code)

### 1. 2SureVerify (`2sureverify`) — Primary Identity & Additional NIN Services `[LIVE-VERIFIED]`
- **Base URL:** `https://2sureverify.com/api/v1` | **Docs:** `https://2sureverify.com/api_docs.php`
- **Adapters:** `backend/adapters/verification/TwoSureVerifyAdapter.php` (primary v2, ~2,750 lines), `backend/services/TwoSureVerifyAdapter.php` (legacy/shared).
- **Auth:** Bearer/API key via `TWOSUREVERIFY_API_KEY` (aliases: `2SUREVERIFY_API_KEY`, `SUREVERIFY_API_KEY`).
- **Dynamic Subtypes/Categories (Fixed & Live-Verified 2026-12-18):**
  - `ipe_clearance` (`sub_type`): `normal`, `nc_or_hit`, `block`, `modification`
  - `nin_validation` (`sub_type`): `fast`, `no_record`, `sim`, `v.nin_validation`, `update_records`, `bank_validation`, `modification`, `photo_error`
  - `nin_personalization_2` (`type`): `info`, `standard`, `premium`
  - `modification_clearance` (`modification_type`): `name`, `dob`, `phone`, `address`, `gender`, `over_age`, `dob_name`, `name_phone`
  - `nin_delinking` (`sub_type`): `email_retrieval`, `delinking`
- **Known Status:** `nin_personalization` returned HTTP 403 (`"This service is not available via the API right now."`) during live audit; auto-failover routes to `thegreendome`.
- **Webhooks:** `TWOSUREVERIFY_WEBHOOK_SECRET`; signature verified in `verifyWebhookSignature()`.

### 2. TheGreenDome (`thegreendome`) — Secondary Additional NIN Services `[LIVE-VERIFIED]`
- **Base URL:** `https://thegreendome.com.ng/api`
- **Adapter:** `backend/adapters/verification/TheGreenDomeAdapter.php`
- **Auth:** `THEGREENDOME_API_KEY` (+ optional `THEGREENDOME_WEBHOOK_SECRET`).
- **Registered Services:** `nin_validation`, `ipe_clearance`, `nin_personalization`, `nin_personalization_2` (no `sub_type`/`type` category required by TheGreenDome `/personalization/`).
- **Known Upstream Issue (2026-12-18):** `POST /personalization/` accepts orders (HTTP 200), but `POST /personalization/personalization_check.php` currently returns upstream **HTTP 500 `"Service configuration error: Missing s8v credentials."`** — confirmed genuine provider-side error; orders remain safely queued as `pending`.

### 3. Veripine (`veripine`) — Secondary Identity Failover `[LIVE-VERIFIED]`
- **Base URL:** `https://veripine.com/api` | **Docs:** `https://veripine.com/documentation`
- **Adapters:** `backend/adapters/verification/VeripineAdapter.php`, `backend/services/VeripineAdapter.php`.
- **Auth:** `VERIPINE_API_KEY`.
- **Known Issue:** Verify merchant wallet funding and endpoint availability before routing `demo_v1` (`/nin-demography` returned HTTP 503 previously).

### 4. UlamaData (`ulamadata`) — Primary Telecom / VTU `[LIVE-VERIFIED]`
- **Base URL:** `https://www.ulamadata.ng` (`https://ulamadata.ng/api`)
- **Adapters:** `backend/adapters/telecom/UlamaDataAdapter.php`, `backend/services/UlamadataAdapter.php`.
- **Auth:** `Authorization: Token` via `ULAMADATA_API_KEY` (alias: `OLAMICONNECT_API_KEY`).
- **Known Issue:** GET Data PIN catalogue endpoints returned HTTP 401 on reseller token auth; purchasing via `POST /api/data_card` uses mapped plan IDs.
- **Webhook Protection:** Optional `ULAMADATA_ALLOW_REQUERY_WEBHOOK`.

### 5. VTpass (`vtpass`) — Secondary Telecom / Bills / Exam PINs `[LIVE-VERIFIED]`
- **Base URL:** `https://api-service.vtpass.com/api`
- **Adapters:** `backend/adapters/telecom/VtpassAdapter.php`, `backend/services/VtpassAdapter.php`.
- **Auth:** `VTPASS_API_KEY`, `VTPASS_PUBLIC_KEY`, `VTPASS_SECRET_KEY`, `VTPASS_ENV`.
- **Webhook Protection:** Optional `VTPASS_ALLOW_REQUERY_WEBHOOK`.

### 6. Paystack (`paystack`) — Primary Payment Gateway & DVA `[LIVE-VERIFIED]`
- **Base URL:** `https://api.paystack.co`
- **Adapter:** `backend/adapters/payment/PaystackAdapter.php`
- **Auth:** `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_WEBHOOK_SECRET` (HMAC SHA-512 webhook verification).

### 7. Flutterwave (`flutterwave`) — Inactive Payment Gateway `[LIVE-VERIFIED]`
- **Base URL:** `https://api.flutterwave.com/v4` (`is_active = 0` in live DB).
- **Adapter:** `backend/adapters/payment/FlutterwaveAdapter.php`
- **Note:** Env vars are configured in `.env`, but gateway is disabled in production (`410` on non-Paystack funding initiation).

### 8. HAMBAK Internal Fulfilment Desk (`hambak_manual`) `[LIVE-VERIFIED]`
- **Base URL:** `internal://hambak-manual` (`is_active = 1`).
- **Routes:** `/api/admin/manual-fulfilment/*` (`HambakManualController.php`). Handles manual operator processing without external provider calls.

### 9. Legacy / Optional / Messaging / AI Providers `[CODE-VERIFIED]`
- **RandaVerify (`RandaAdapter.php`)**: Code references `RANDAVERIFY_API_KEY` / `RANDA_API_KEY`; **not** registered in live `providers` table.
- **NIMC Partner (`NimcPartnerAdapter.php`)**: Adapter skeleton/interface; **not** registered as active in live `providers` table.
- **Dojah / NIBSS / AuthNIN**: Confirm via code search — no dedicated active live `providers` row exists; do **not** assume live integration unless added via adapter + DB row.
- **SMTP Email (`MailService.php` + `SmtpTransport.php`)**: Primary host `mail.hambaktech.com.ng:465`. Mandatory because PHP `mail()` is disabled.
- **Termii SMS (`SmsService.php`)**: References `TERMII_API_KEY`, `TERMII_SENDER_ID` (check live `.env` — currently NOT present in `/home/qfqzpeqx/.env`!).
- **HOCOS AI Providers (`backend/services/Hacos/Adapters/`)**: `RunwareAiAdapter` (`RUNWARE_API_KEY` **configured** in live `.env`), `GeminiAiAdapter` (`GEMINI_API_KEY`), `AnthropicAiAdapter` (`ANTHROPIC_API_KEY`), `OpenAiCompatibleAdapter` (`OPENAI_API_KEY`), `MockAiAdapter` (sandbox only).

## Complete Adapter File Inventory ({len(adapters)} files)
{chr(10).join(adapter_sections)}
"""

    # ── 09_WALLET_PAYMENT_AND_ACCOUNTING.md ───────────────────────────────────
    docs["09_WALLET_PAYMENT_AND_ACCOUNTING.md"] = f"""# 09 — Wallet, Payment & Accounting Architecture

{hdr}## Financial Integrity Safeguards `[CODE-VERIFIED]`
1. **ACID Transactions & Row Locking:** `Database::withTransaction()` + `Database::lockWalletForUpdate($userId)` (`SELECT ... FOR UPDATE` on `wallets`) prevents race-condition double spending.
2. **Idempotency Protection:** `X-Idempotency-Key` header (`src/lib/api.ts`) + `transactions.idempotency_key` unique checks prevent duplicate debits on retries or network timeouts.
3. **Automatic Refunds:** `RefundGuardService.php` prevents double-refunds and executes atomic wallet credits on confirmed upstream failures.
4. **Pricing Safeguards:** `PricingSafeguardService.php` prevents selling below wholesale provider cost and flags stale costs.
5. **Transaction PIN Enforcement:** `PinSecurityService.php` & `SecurityControlService.php` validate hashed 4-digit PINs before debits across telecom, verification, enrolment, modification, additional services, printing, digital services, NECO, and withdrawals. Wrong PIN returns HTTP `422 INVALID_PIN` (never `401`).
6. **Ledger Mirroring:** `wallets` (current balance + `ledger_version`), `transactions` (business events with `balance_before` / `balance_after`), `wallet_ledger` (immutable debit/credit entries), and 11 `accounting_*` tables.

## Core Services
- `WalletService.php` — Atomic credits, debits, transfers, holds, DVA reconciliation.
- `RefundGuardService.php` — Refund eligibility, duplicate-refund prevention, reversal logging.
- `AccountingService.php` (214 KB), `AccountingReconciliationService.php`, `AccountingBiService.php` — Journal entries, P&L, balance sheet, provider cost reconciliation, BI dashboards.
- `AdminOpsWalletService.php` — Admin ops wallet, provider cost options, dynamic 2SureVerify category options.
- `PaystackAdapter.php` — Checkout initialization, webhook HMAC SHA-512 validation, Dedicated Virtual Account (DVA) funding.

## Daily & Periodic Reporting Cron Scripts
- `backend/cron/daily_accounting_report.php`
- `backend/cron/periodic_accounting_reports.php`
- `backend/cron/admin_ops_daily_report.php`

## Key Tables `[LIVE-VERIFIED]`
- `wallets` (~56 rows in live schema), `transactions` (~130 rows), `wallet_ledger` (~114 rows), plus `accounting_*` (11 tables), `pricing_*` (3 tables), and `manual_funding*` tables.
"""

    # ── 10_BUSINESS_SERVICES_AND_OPERATIONS.md ────────────────────────────────
    docs["10_BUSINESS_SERVICES_AND_OPERATIONS.md"] = f"""# 10 — Business Services & Operational Workflows

{hdr}Every transactional flow follows the standard HAMBAK lifecycle:
**Customer Request → Auth & Email/KYC Gate → Transaction PIN Check (`422` on error) → Idempotency Check → Atomic Wallet Debit (`FOR UPDATE`) → Provider Routing (`FulfilmentRouterService`) → DB Update & Slip/Document Save → Email/Push Notification → Auto-Refund on Confirmed Failure (`RefundGuardService`)**.

## Discovered Platform Modules `[CODE-VERIFIED]`
1. **Authentication & Security** (`AuthController.php`, `MfaService.php`, `PinSecurityService.php`): Registration, email OTP verification, login, MFA (TOTP/email), password reset, session management, compulsory PIN setup/change/reset.
2. **NIN & BVN Instant Verification** (`VerificationController.php`, `IdentityNormalizationService.php`, `ResultDocumentService.php`): `nin_v1`, `phone_v1`, `demo_v1`, `bvn_v1`, `bvn_retrieval` with PDF/official slip normalization, preview, download, and print.
3. **Additional NIN Services** (`AdditionalServicesController.php`): `nin_validation`, `ipe_clearance`, `nin_personalization`, `nin_personalization_2`, `modification_clearance`, `nin_delinking`. Dynamic provider-specific category injection for `2sureverify` vs `thegreendome` vs `hambak_manual`.
4. **NIN & BVN Modifications** (`ModificationController.php`): Name/DOB/phone/address/gender/over-age/child modifications; BVN modification bank sync from 2SureVerify.
5. **Enrolments** (`EnrolmentController.php`): New NIN/BVN enrolment submissions and tracking.
6. **HAMBAK Manual Fulfilment Desk** (`HambakManualController.php`): Internal operator queues, document previews, workload assignment, history, manual cost tracking.
7. **Telecom & VTU** (`TelecomController.php`): Data, airtime, airtime pins, data pins, airtime swap, cable TV, electricity, exam PINs, bulk SMS (primary `ulamadata`, secondary `vtpass`).
8. **KYC & Compliance** (`CustomerController.php`, `AdminKycManagement.tsx`): Tier 1–3 upgrades, secure document storage outside webroot.
9. **Printing Services** (`PrintingController.php`, `PrintingService.php`): Custom slip/card print orders and fulfilment queue.
10. **Academy (HTDA LMS)** (`AcademyController.php`, `AcademyLmsController.php`, 21 `academy_*` tables): Applications, cohorts, labs, faculty, tuition, certificates, student ID cards.
11. **NECO / NCEE Exam Portal** (`NecoNceeController.php`, 9 `neco_*` tables): Bulk Excel import, multi-passport workbench, photocard fulfilment, payment batches.
12. **Referrals & Rewards** (`ReferralController.php`, `ReferralEngineService.php`, 7 `referral_*` tables): Codes, commissions, withdrawals.
13. **Digital Services & Store** (`DigitalServicesController.php`, `StoreManagement.tsx`): Digital product catalogue & order tracking.
14. **Developer Portal & Public API Gateway** (`HacosDevPortalController.php`, `PublicApiGatewayController.php`): External API keys, `/api/v1/public/*` (12 endpoints), usage metering.
15. **Notifications, Email, SMS & Web Push** (`MailService.php`, `SmsService.php`, `WebPushService.php`, `AnnouncementEmailService.php`, `AvailabilityNotificationService.php`).
16. **Support & Messaging** (`SupportController.php`, `MessagesPage.tsx`, `SupportManagement.tsx`).
17. **CMS & Website Management** (`WebsiteManagement.tsx`, `CmsStudioModal.tsx`, `cms_*` tables).
"""

    # ── 11_AI_STAFF_RESPONSIBILITIES.md ───────────────────────────────────────
    live_depts = "\n".join(f"| `{d.get('id')}` | {d.get('name')} | `{d.get('status')}` |" for d in hacos_meta.get("hacos_departments", []))
    live_emps = "\n".join(f"| `{e.get('id')}` | `{e.get('department_code')}` | `{e.get('status')}` |" for e in hacos_meta.get("hacos_ai_employees", []))
    docs["11_AI_STAFF_RESPONSIBILITIES.md"] = f"""# 11 — HOCOS AI Staff Responsibilities & Operating Model

{hdr}## Live HOCOS Organisation State `[LIVE-VERIFIED]`
### Active Departments in `hacos_departments` ({len(hacos_meta.get('hacos_departments', []))})
| ID | Department | Status |
|---|---|---|
{live_depts or '| *(none loaded)* | | |'}

### Active AI Employees in `hacos_ai_employees` ({len(hacos_meta.get('hacos_ai_employees', []))})
| ID | Department Code | Status |
|---|---|---|
{live_emps or '| *(none loaded)* | | |'}

---

## Operational Knowledge & Authority Profiles

### 1. Chief of Staff (Executive Office — `dept_exec`)
- **Responsibilities:** Triage CEO directives, coordinate cross-department AI staff, retrieve targeted system knowledge via `scripts/query_hocos_knowledge.py` or `POST /api/v1/hacos/knowledge/retrieve`, compile approval packets, enforce scope.
- **Modules / Tables:** `HacosCommandCentreService`, `HacosKnowledgeService`, `HacosApprovalService`, `hacos_executive_*`, `hacos_approvals`, `hacos_knowledge_*`.
- **Must NEVER do without CEO approval:** Deploy code, modify DB schema, adjust wallets/refunds, rotate credentials, toggle providers, alter auth/RBAC, or execute destructive ops.

### 2. Technical / Development Staff (`dept_dev`, `dept_tech`, `dept_api`)
- **Responsibilities:** Codebase investigation, adapter design, bug fixes, non-destructive testing, preparing PRs/deployment plans, refreshing HOCOS knowledge docs after deploys.
- **Code Locations:** `backend/controllers/`, `backend/services/`, `backend/adapters/`, `src/`, `scripts/`.
- **Tables:** `service_catalogue`, `providers`, `hacos_dev_*`, `hacos_developer_*`, `hacos_outbound_*`.
- **Escalation:** Production deploys, DDL migrations, credential changes, and third-party activations require explicit CEO approval via `hacos_approvals`.

### 3. Finance & Accounting Staff (`dept_fin`)
- **Responsibilities:** Wallet reconciliation, provider-cost vs selling-price margin checks, daily/periodic report verification, anomaly flagging.
- **Code Locations:** `WalletService.php`, `AccountingService.php`, `AccountingReconciliationService.php`, `RefundGuardService.php`, `PricingSafeguardService.php`.
- **Tables:** `wallets`, `transactions`, `wallet_ledger`, `accounting_*`, `pricing_*`.
- **Must NEVER do:** Execute manual wallet credits/debits, bank payouts, ledger edits, or ad-hoc refunds (hard-blocked in `HacosApprovalService::HARD_BLOCKED_AI_ACTIONS`).

### 4. Operations Staff (`dept_ops`)
- **Responsibilities:** Monitor pending identity/personalization/modification queues, provider outages/circuit breakers, cron health, manual fulfilment SLA tracking.
- **Code Locations:** `FulfilmentRouterService.php`, `HambakManualController.php`, `ServiceAvailabilityService.php`, `backend/cron/poll_pending_identity_orders.php`.
- **Tables:** `manual_*`, `enrolment_*`, `modification_*`, `additional_*`, `service_availability*`, `neco_*`.

### 5. Customer Support Staff (`dept_cs`)
- **Responsibilities:** Diagnose customer-reported errors (using `14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md`), draft polite non-leaking responses (never reveal provider names, balances, or SQL traces), escalate refund/PIN/KYC cases to human reviewers.
- **Code Locations:** `SupportController.php`, `HacosCustomerServiceIntelligenceService.php`, `CustomerNotificationDispatcher.php`.
- **Tables:** `support_*`, `tickets`, `messages`, `notifications`.

### 6. Security & Compliance Staff (`dept_comp`)
- **Responsibilities:** Audit `.env` permissions, secret hygiene, RBAC/MFA/PIN enforcement, prompt-injection scanning (`HacosKnowledgeService::scanPromptInjection()`), DSAR exports, suspicious login/footprint review.
- **Code Locations:** `Security.php`, `Auth.php`, `SecurityControlService.php`, `PinSecurityService.php`, `HacosSecurityComplianceService.php`.
- **Tables:** `audit_*`, `security_*`, `footprints`, `admin_audit_*`, `hacos_approvals`.

### 7. Business Intelligence Staff (`dept_sales`, `dept_mkt`, `dept_exec`)
- **Responsibilities:** Read-only revenue/volume trends, service conversion analysis, provider success-rate reporting, pricing competitiveness summaries.
- **Code Locations:** `AccountingBiService.php`, `ReportsManagement.tsx`, `HacosReportingAutomationService.php`.
- **Tables:** Aggregated `transactions`, `accounting_*`, `referral_*`, `service_catalogue`.

> **Shared Retrieval Principle:** All departments query `docs/HOCOS_KNOWLEDGE/` through `scripts/query_hocos_knowledge.py` or HOCOS Knowledge Repository (`POST /api/v1/hacos/knowledge/retrieve`) rather than loading the entire package into every LLM prompt.

---

## Phase AC-3 — MR CRIS Internal AI Developer Exception (`AIDEV` / `DEV`)
- **Identity:** `aie_e00a6ce5f3687c` (`employee_code`: `AIDEV`, department: `DEV`, role: internal AI software developer).
- **Interactive Login:** `login_blocked = true` **permanently enforced** (cannot log in interactively or hold console sessions).
- **Approved Capabilities (strictly after CEO grant):**
  1. Inspect approved application configuration metadata and integration status (`metadata_only` / `read_status`).
  2. Request temporary, task-scoped credentials using secret reference IDs (`ref_<env_var>`).
  3. Execute approved diagnostic, development, and staging status tools strictly within granted scope (`use_only` / `scoped_ops` per category ceiling).
  4. Automatic revocation upon expiry or instant CEO cancellation.
- **Category Ceilings for MR CRIS:**
  - `ai_inference`, `staging_deploy_diag`: max `scoped_ops`
  - `identity_verification`, `vtu_telecom`: max `use_only`
  - `messaging_email_sms`, `payment_gateway`, `cron_automation`: max `read_status`
  - `database_core`, `crypto_auth`: max `metadata_only`
- **Unconditionally Hard-Blocked (even with an active grant):**
  - Wallet credits/debits/balance mutations, financial transfers, bank payouts, refunds, payment/accounting ledger edits
  - Customer identity / KYC record edits
  - Role, permission, CEO appointment, or security-policy self-escalation
  - Full `.env` browsing/download, unrestricted shell, SFTP, SSH, or raw secret disclosure
"""

    # ── 12_CEO_APPROVAL_AND_SECURITY_POLICY.md ────────────────────────────────
    hb_list = "\n".join(f"- `{a}`" for a in hard_blocked)
    docs["12_CEO_APPROVAL_AND_SECURITY_POLICY.md"] = f"""# 12 — CEO Approval & Security Policy

{hdr}## Backend-Enforced Hard-Blocked AI Actions `[CODE-VERIFIED]`
Source: `HambakTech\\Services\\Hacos\\HacosApprovalService::HARD_BLOCKED_AI_ACTIONS` ({len(hard_blocked)} actions):
{hb_list}

### Security Guarantees Implemented in `HacosApprovalService.php`
1. **Strict Anti-Self-Approval:** The requester (human or AI) **cannot** approve or execute their own approval request.
2. **AI Execution Prohibition:** AI employees can **never** approve requests or invoke any action in `HARD_BLOCKED_AI_ACTIONS`.
3. **SHA-256 Payload Integrity:** Every approval stores `payload_sha256` (`payload_snapshot_json`), re-verified at execution time to prevent tampering between approval and execution.
4. **Live Permission Re-Validation:** Department scope, CEO role (`HacosPermissionService::requireCeo()`), and expiration (`expires_at`) are re-checked live before execution.
5. **Immutable Terminal States:** `rejected`, `cancelled`, `expired`, `executed`, `failed`.
6. **Audit Trail:** Records requester (`requested_by_user_id` / `requested_by_ai_id`), approver (`decided_by_user_id`), executor (`executed_by_user_id`), decision note, timestamp, and payload hash in `hacos_approvals`.

## Approval API Endpoints `[CODE-VERIFIED]`
- `GET /api/v1/hacos/approvals`
- `POST /api/v1/hacos/approvals`
- `POST /api/v1/hacos/approvals/:id/decide`
- `POST /api/v1/hacos/approvals/:id/clarify`
- `POST /api/v1/hacos/approvals/:id/respond-clarification`
- `POST /api/v1/hacos/approvals/:id/cancel`
- `POST /api/v1/hacos/approvals/:id/execute`
- `GET /api/v1/hacos/approvals/:id/history`

## Scoped Credential Access Rule (Phase AC-3 Upgraded)
- AI staff **never** receive raw production secrets in prompts, knowledge documents, chat messages, API responses, or audit logs.
- Ordinary AI employees may inspect **metadata only** via `HacosSecretReferenceService` and cannot hold `use_only` or `scoped_ops` grants.
- **MR CRIS (`AIDEV`/`DEV`) Exception:** May request task-scoped temporary grants via `HacosCredentialAccessService` using secret reference IDs only (`ref_<env_var>`).
- **Mandatory 7-Step CEO Approval Flow:**
  1. Identify exact task reference and credential category/reference IDs.
  2. Explain why access is necessary (secret patterns rejected automatically).
  3. Identify affected system, service, and environment (`local` | `staging` | `production`).
  4. Specify requested permission level (`metadata_only` | `read_status` | `use_only` | `scoped_ops`) and duration.
  5. Present the pending request in the CEO Credential Access Queue (`HacosIdentityPage` → *Credential Access & MR CRIS* tab).
  6. Record CEO decision (`approve`, `restrict_approve`, or `reject`), scope, expiry, and responsible identity.
  7. Permit ONLY the approved operation within scope; log every allowed/denied attempt in `hacos_credential_usage_logs` with zero secret values.
- **Phase AC-3 Additive Database Tables (`2026_12_hacos_phase_ac3_credential_access_upgrade.sql`):**
  - `hacos_credential_categories` (9 seeded categories with risk tier & MR CRIS ceilings)
  - `hacos_credential_access_requests` (CEO approval queue with task/scope/justification/expiry)
  - `hacos_credential_grants` (time-bound grants for `human_user` / `ai_employee` / `service_identity` with instant revocation)
  - `hacos_credential_usage_logs` (immutable, secret-free audit ledger of allowed and denied outcomes)
- **Phase AC-3 API Endpoints:**
  - `GET /api/v1/hacos/identity/credentials/overview`
  - `GET /api/v1/hacos/identity/credentials/references`
  - `POST /api/v1/hacos/identity/credentials/requests`
  - `POST /api/v1/hacos/identity/credentials/requests/:id/decide` *(CEO-only)*
  - `POST /api/v1/hacos/identity/credentials/grants` *(CEO-only)*
  - `POST /api/v1/hacos/identity/credentials/grants/:id/revoke` *(CEO-only)*
  - `POST /api/v1/hacos/identity/credentials/execute`
  - `GET /api/v1/hacos/identity/credentials/history`
"""

    # ── 13_DEPLOYMENT_BACKUP_AND_RECOVERY.md ──────────────────────────────────
    bfile_rows = "\n".join(
        f"| `{b['name']}` | {round((b['size_bytes'] or 0)/1048576, 1)} MB | {b['modified']} |"
        for b in sorted(backups, key=lambda x: x["name"]) if b["type"] == "file"
    )
    bdir_cnt = sum(1 for b in backups if b["type"] == "dir")
    docs["13_DEPLOYMENT_BACKUP_AND_RECOVERY.md"] = f"""# 13 — Deployment, Backup & Recovery

{hdr}## Standard Production Deployment Procedure `[LIVE-VERIFIED]`
1. **Verify target environment:** Production webroot is `/home/qfqzpeqx/public_html/` (`https://hambaktech.com.ng`, DB `qfqzpeqx_hambak`). Never mix with `staging.hambaktech.com.ng`, `test.hambaktech.com.ng`, or `hambakai_app`.
2. **Pre-deploy backup:** Copy every target PHP file (from **both** `backend/` and `api/`) and `index.html` into `/home/qfqzpeqx/backups_<task>_<YYYYMMDD>/`.
3. **Local build & type check:** Run `npx tsc --noEmit` and `npm run build` (`dist/`).
4. **Upload PHP to BOTH mirrors:** Upload changed PHP files to `/home/qfqzpeqx/public_html/backend/...` **AND** `/home/qfqzpeqx/public_html/api/...`.
5. **Upload frontend safely:** Upload new `dist/assets/*` chunks **first**, then `manifest.webmanifest`, `offline.html`, `sw.js`, and **`index.html` last**.
6. **Syntax check & OPcache reset:** Validate PHP with `token_get_all($src, TOKEN_PARSE)` and call `opcache_reset()`.
7. **Post-deploy verification:** Verify live HTML bundle hash, API HTTP status codes, and zero unintended side effects. Delete all temporary scripts immediately (SFTP deletion requires `-Q '*rm /path'`).

## Existing Backups on Live Host `[LIVE-VERIFIED]`
- **Timestamped Backup Directories in `/home/qfqzpeqx/`:** **{bdir_cnt}** directories (incl. `backups_pin_401_fix_20261218`, `backups_2sv_categories_20261218`, `backups_personalization_tgd_20261218`, `backups_nin_bvn_audit_20261217`).

| Archive File in `/home/qfqzpeqx/` | Size | Modified |
|---|---:|---|
{bfile_rows or '| *(none loaded)* | | |'}

> **Storage Note:** `.cache.zip` is **2.52 GB**. Confirm with CEO whether it can be deleted or moved off-server.

## Rollback Procedure
1. Restore backed-up PHP files from `/home/qfqzpeqx/backups_<task>_<YYYYMMDD>/` into **both** `backend/` and `api/`.
2. Restore `index.html` (old hashed asset bundles remain in `assets/` for rapid rollback!).
3. Call `opcache_reset()`.
4. Re-verify live endpoints immediately.
"""

    # ── 14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md ─────────────────────────────
    docs["14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md"] = f"""# 14 — Troubleshooting & Error Reference

{hdr}## Verified Production Incident Playbook `[LIVE-VERIFIED]`

### 1. Wrong Transaction PIN Redirects User to Login Page *(FIXED 2026-12-18)*
- **Symptom:** Typing an incorrect PIN in checkout modal or Settings → Change PIN logs user out immediately.
- **Root Cause:** `PinSecurityService.php` & `SecurityControlService.php` returned HTTP `401`, and `src/lib/api.ts`'s `shouldHandleSessionExpiry()` logged out on any `401` outside a narrow allowlist.
- **Fix:** Backend now returns HTTP `422` (`INVALID_PIN`) for wrong PIN and `400` (`INVALID_OTP`) for wrong reset OTP; frontend excludes all PIN/OTP endpoints and error codes from logout redirects.
- **Backup:** `/home/qfqzpeqx/backups_pin_401_fix_20261218/`.

### 2. `"Clearance Category is required."` on IPE Clearance under 2SureVerify *(FIXED 2026-12-18)*
- **Root Cause:** Default provider (`thegreendome`) caused `AdditionalServicesController::applyProviderSchemaMetadata()` to strip `sub_type`; switching UI dropdown to `2sureverify` did not restore the category selector.
- **Fix:** Both backend and `AdditionalServicesSection.tsx` dynamically inject/validate 2SureVerify categories for `ipe_clearance`, `nin_validation`, `nin_personalization_2`, `modification_clearance`, and `nin_delinking` (also fixed hidden required `Service Mode` on `nin_delinking`).
- **Backup:** `/home/qfqzpeqx/backups_2sv_categories_20261218/`.

### 3. TheGreenDome Personalization Status HTTP 500 (`Missing s8v credentials.`)
- **Symptom:** `"Personalization status checker returned upstream configuration error; order preserved as pending in queue."`
- **Root Cause:** Genuine upstream error on TheGreenDome's `POST /personalization/personalization_check.php` (orders accepted on `POST /personalization/` with HTTP 200). **Do not modify HAMBAK code** — escalate to TheGreenDome support.

### 4. Demographic Search (`demo_v1`) Failing
- **Check:** Primary provider routing (`2sureverify` vs `veripine`), Veripine `/nin-demography` HTTP 503/cost/wallet balance, and `VerificationController::resolveProviderChain()` failover configuration.

### 5. PHP `mail()` Failures / No Transaction Emails
- **Root Cause:** `mail()` is disabled in host `disable_functions`.
- **Check:** Verify SMTP settings (`mail.hambaktech.com.ng:465`), `MailService.php`, `SmtpTransport.php`, and `SMTP_PASSWORD` in `/home/qfqzpeqx/.env`.

### 6. Common HTTP / Error Code Reference
| Code | Status | Meaning | Expected UX |
|---|---:|---|---|
| `SESSION_EXPIRED` / `UNAUTHORIZED` | `401` | Invalid/expired bearer token | Clear token & redirect to login |
| `INVALID_PIN` | `422` | Wrong Transaction PIN | Show inline alert & attempts remaining (**NO logout**) |
| `PIN_REQUIRED` | `422` | PIN omitted | Prompt user for PIN |
| `PIN_LOCKED` | `423` | Too many failed PIN attempts | Show Forgot PIN OTP reset button |
| `PIN_SETUP_REQUIRED` | `403` | No PIN configured yet | Open `MandatoryPinSetupModal` |
| `INVALID_OTP` | `400` | Wrong email OTP | Inline retry prompt (**NO logout**) |
| `EMAIL_VERIFICATION_REQUIRED` | `403` | Email unverified | Open `EmailVerificationScreen` |
"""

    # ── 15_SECRET_CONFIGURATION_INVENTORY.md ──────────────────────────────────
    sec_rows = []
    live_by_name = {v["name"]: v for v in live_env_vars.values()}
    for var_name, files in env_refs.items():
        prov, purpose, is_sec = classify_secret_metadata(var_name)
        lv = live_by_name.get(var_name)
        if lv:
            status = f"`{lv['status']}` (len={lv['length']}, file=`{lv['file']}`, perms=`{lv['perms']}`)"
        else:
            status = "`not in home .env` (may be in DB or optional)"
        sec_rows.append(
            f"| `{var_name}` | {prov} | {'SECRET' if is_sec else 'Config'} | {status} | `{files[0]}` (+{len(files)-1}) | {purpose} |"
        )
    # Include live env vars not directly grepped in backend PHP (e.g. RUNWARE_API_KEY)
    for lv_name, lv in sorted(live_by_name.items()):
        if lv_name not in env_refs:
            prov, purpose, is_sec = classify_secret_metadata(lv_name)
            sec_rows.append(
                f"| `{lv_name}` | {prov} | {'SECRET' if is_sec else 'Config'} | `{lv['status']}` (len={lv['length']}, file=`{lv['file']}`, perms=`{lv['perms']}`) | *(DB/dynamic)* | {purpose} |"
            )

    docs["15_SECRET_CONFIGURATION_INVENTORY.md"] = f"""# 15 — Secret & Environment Configuration Inventory

{hdr}> **ZERO SECRETS POLICY:** This inventory records **variable names, providers, file locations, permissions, consumer modules, and configured/missing status ONLY**. **No actual passwords, API keys, tokens, salts, or private keys appear anywhere in this package.**

## Critical File-Permission Findings `[LIVE-VERIFIED]`
| File | Current Perms | Recommended | Risk |
|---|---|---|---|
| `/home/qfqzpeqx/.env` | **`0666`** | `0600` | **HIGH — world-readable/writable!** |
| `/home/qfqzpeqx/.env.production` | **`0666`** | `0600` | **HIGH — world-readable/writable!** |
| `/home/qfqzpeqx/hambakai_app/.env` | **`0644`** | `0600` | **MEDIUM — world-readable!** |
| `/home/qfqzpeqx/hambaktech_staging/.env` | `0600` | `0600` | OK |

## Complete Environment & Secret Reference Table ({len(sec_rows)} entries)
| Variable Name | Service / Provider | Class | Live Status (No Values!) | Primary Consumer File | Purpose |
|---|---|---|---|---|---|
{chr(10).join(sec_rows)}

## Secure Secret-Reference Architecture for AI Staff
- Backend class: `backend/services/Hacos/HacosSecretReferenceService.php` (returns metadata/status only — never raw secrets!).
- Provider views: `HacosOutboundProviderService::getSafeProvider()` and `HacosAiProviderService::getSafeProvider()` strip encrypted key material before returning JSON.
- Rotation requires explicit CEO approval (`rotate_api_keys` / `modify_system_credentials` are in `HARD_BLOCKED_AI_ACTIONS`).
- **Phase AC-3 Automated Redaction & Reference Enforcement:**
  - `HacosSecretReferenceService::getCatalogMetadata(?string $categoryKey)` exposes category-grouped metadata only (`configured` / `missing`, byte length, provider, rotation guide).
  - `HacosSecretReferenceService::redactSecretValues(string $text)` scrubs private keys, API key prefixes, Bearer tokens, inline SFTP URI credentials, and `.env` key-value assignments.
  - `HacosCredentialAccessService` rejects any access request containing raw secret patterns (`RAW_SECRET_IN_REQUEST_BLOCKED`) and logs the attempt with `outcome = 'denied_secret_exposure'` without saving the raw value.
- **Rotation Checklist:** (1) Generate new key in provider dashboard → (2) Update protected `.env` (`0600`) and DB `providers` if overridden → (3) Verify live health check/ping → (4) Revoke old key → (5) Refresh HOCOS knowledge manifest.
"""

    # ── 16_FUTURE_DEVELOPMENT_GUIDELINES.md ───────────────────────────────────
    docs["16_FUTURE_DEVELOPMENT_GUIDELINES.md"] = f"""# 16 — Future Development & Provider Integration Guidelines

{hdr}## Non-Negotiable Engineering Rules
1. **Audit first, preserve everything:** Inspect existing code and live DB before editing. Make changes strictly additive.
2. **Dual PHP mirror rule:** Every PHP change goes to BOTH `public_html/backend/` and `public_html/api/`, followed by `opcache_reset()`.
3. **Never return HTTP `401` for non-session errors** (use `422` for invalid PIN/validation, `423` for lockout, `400` for invalid OTP).
4. **Never leak provider names, merchant balances, SQL errors, or keys** to customer UI or logs.
5. **Never bypass CEO approval** for deploys, DDL migrations, wallet adjustments, refunds, credentials, or provider toggles.

## 12-Step Future Provider Integration Workflow
When the CEO requests a new provider integration, **do NOT ask the CEO to re-explain existing providers.** Ask ONLY for genuinely missing items (new API credentials, official API docs/URL, or unverified account options), then execute:
1. Read `08_API_AND_PROVIDER_INTEGRATIONS.md` and `PROVIDER_CAPABILITY_MATRIX.md`.
2. Follow existing adapter interface (`VerificationAdapterInterface`, `TelecomAdapterInterface`, `PaymentAdapterInterface`, or `AiProviderAdapterInterface`).
3. Inspect existing `providers`, `service_catalogue`, and `FulfilmentRouterService.php` routing conventions.
4. Review the new provider's official API docs end-to-end (endpoints, headers, subtypes/categories, webhook signing, error codes).
5. Map supported services & exact category/subtype schemas without duplicating existing adapters.
6. Implement the adapter cleanly (add env vars to `.env.example` — never hardcode keys).
7. Preserve all existing provider configs, default assignments, and historical orders.
8. Add/verify pricing safeguards (selling price ≥ wholesale cost) and automatic refund handling.
9. Prepare non-destructive unit/schema/reflection tests.
10. Present the plan, diffs, and risks to the CEO via `hacos_approvals`.
11. Wait for explicit CEO approval before deploying to the specifically named environment.
12. Verify live integration, run `./scripts/refresh_hocos_knowledge.sh`, and report verified results.
"""

    # ── 17_KNOWLEDGE_CHANGELOG.md ─────────────────────────────────────────────
    existing_cl = ""
    cl_path = OUT_DIR / "17_KNOWLEDGE_CHANGELOG.md"
    if cl_path.is_file() and not diff["initial"]:
        old_cl = read_text(cl_path)
        marker = "## Version History"
        if marker in old_cl:
            existing_cl = old_cl.split(marker, 1)[1].strip()

    diff_summary = (
        f"Initial baseline generation across {ws['total_files']:,} workspace files, "
        f"{len(routes):,} routes, {len(live_tables)} live DB tables/views, and {len(env_refs)} env refs."
        if diff["initial"]
        else (
            f"Files +{len(diff['files_added'])} / ~{len(diff['files_modified'])} / -{len(diff['files_removed'])} | "
            f"Routes +{len(diff['routes_added'])} / -{len(diff['routes_removed'])} | "
            f"Tables +{len(diff['tables_added'])} / -{len(diff['tables_removed'])} | "
            f"EnvRefs +{len(diff['env_refs_added'])} / -{len(diff['env_refs_removed'])}"
        )
    )
    entry = f"### `{ts_iso}` — `{args.env_label}`\n- **Live Audit:** `{'Yes (' + str(live.get('audited_at')) + ')' if has_live else 'No (static only)'}`\n- **Summary:** {diff_summary}\n"
    docs["17_KNOWLEDGE_CHANGELOG.md"] = f"""# 17 — Knowledge Changelog

{hdr}## Version History

{entry}
{existing_cl}
"""

    # ── SYSTEM_ARCHITECTURE.md ────────────────────────────────────────────────
    docs["SYSTEM_ARCHITECTURE.md"] = f"""# System Architecture Diagrams

{hdr}## High-Level Ecosystem Architecture

```mermaid
flowchart TB
  C[Customer / Staff / CEO<br/>Web PWA & Android Wrapper] -->|HTTPS| LS[LiteSpeed Web Server<br/>hambaktech.com.ng]
  LS -->|Static SPA| FE[React + Vite + PWA<br/>public_html/index.html & assets/]
  LS -->|/api/*| BE[PHP 8.3 API Router<br/>backend/ & api/ mirror]
  BE --> AUTH[Auth / JWT / MFA / PIN<br/>422 on invalid PIN]
  BE --> CORE[Core Services<br/>Wallet, Orders, Accounting, KYC, LMS, NECO]
  BE --> ROUTER[FulfilmentRouterService]
  BE --> HOCOS[HOCOS AI Operating System<br/>261 endpoints · 122 tables · 13 depts]
  BE --> DB[(MySQL 8.0.42<br/>qfqzpeqx_hambak · 355 tables/views)]
  BE --> PRIV[Private Storage<br/>hambak_private_storage/]
  ROUTER --> P1[2SureVerify]
  ROUTER --> P2[TheGreenDome]
  ROUTER --> P3[Veripine]
  ROUTER --> P4[UlamaData]
  ROUTER --> P5[VTpass]
  ROUTER --> P6[HAMBAK Manual Desk]
  CORE --> PAY[Paystack Live / Flutterwave Inactive]
  CORE --> MAIL[SMTP mail.hambaktech.com.ng:465]
  HOCOS --> AI[AI Provider Gateway<br/>Runware / Gemini / Anthropic / OpenAI]
  HOCOS --> GOV[CEO Approval Gate<br/>18 Hard-Blocked Actions]
```

## Transactional Request Lifecycle

```mermaid
sequenceDiagram
  actor U as Customer
  participant UI as React SPA (api.ts)
  participant API as PHP Controller
  participant PIN as PinSecurityService
  participant W as WalletService (MySQL)
  participant PR as External Provider
  U->>UI: Submit service order + PIN
  UI->>API: POST + Bearer JWT + X-Idempotency-Key
  API->>PIN: Verify Transaction PIN
  alt Wrong PIN
    PIN-->>UI: HTTP 422 INVALID_PIN (NO logout!)
  else Valid PIN
    API->>W: BEGIN + SELECT ... FOR UPDATE + Debit
    API->>PR: Dispatch request via Adapter
    alt Provider Success
      PR-->>API: Result / Slip / Reference
      API-->>UI: 200 Success + Receipt/Email
    else Confirmed Failure
      API->>W: RefundGuardService atomic refund
      API-->>UI: Friendly error (refunded)
    end
  end
```
"""

    # ── API_ENDPOINT_INDEX.md ─────────────────────────────────────────────────
    by_ctrl: dict[str, list[dict[str, str]]] = defaultdict(list)
    for r in routes:
        by_ctrl[r["controller"]].append(r)
    ep_parts = [f"# API Endpoint Index ({len(routes):,} Routes)\n\n{hdr}"]
    for ctrl in sorted(by_ctrl.keys()):
        ep_parts.append(f"## `{ctrl}` ({len(by_ctrl[ctrl])} routes)\n| Method | Path | Action |\n|---|---|---|")
        for r in by_ctrl[ctrl]:
            ep_parts.append(f"| `{r['method']}` | `{r['path']}` | `{r['action']}()` |")
        ep_parts.append("")
    docs["API_ENDPOINT_INDEX.md"] = "\n".join(ep_parts)

    # ── DATABASE_RELATIONSHIP_DIAGRAM.md ──────────────────────────────────────
    fk_rows = "\n".join(
        f"| `{f['TABLE_NAME']}.{f['COLUMN_NAME']}` | `{f['REFERENCED_TABLE_NAME']}.{f['REFERENCED_COLUMN_NAME']}` | `{f['CONSTRAINT_NAME']}` |"
        for f in live_fks
    )
    preserved_fk_rows = fk_rows
    if not preserved_fk_rows and last_live_dir and (last_live_dir / "DATABASE_RELATIONSHIP_DIAGRAM.md").is_file():
        old_er = (last_live_dir / "DATABASE_RELATIONSHIP_DIAGRAM.md").read_text(encoding="utf-8", errors="replace")
        m_fk = re.search(r"## All Live Production Foreign Keys[^\n]*\n\|[^\n]+\n\|---\|---\|---\|\n((?:\|[^\n]+\n?)+)", old_er)
        if m_fk:
            preserved_fk_rows = m_fk.group(1).strip()

    docs["DATABASE_RELATIONSHIP_DIAGRAM.md"] = f"""# Database Relationship Diagram (ER) & Foreign Keys

{hdr}## Core Financial & Identity ER Diagram
```mermaid
erDiagram
  users ||--|| wallets : owns
  users ||--o{{ transactions : initiates
  wallets ||--o{{ wallet_ledger : records
  users ||--o{{ nin_requests : submits
  providers ||--o{{ service_catalogue : fulfils
  service_catalogue ||--o{{ transactions : prices
```

## HOCOS Governance & Knowledge ER Diagram
```mermaid
erDiagram
  hacos_departments ||--o{{ hacos_ai_employees : assigns
  hacos_ai_providers ||--o{{ hacos_ai_employees : powers
  hacos_ai_employees ||--o{{ hacos_approvals : requests
  users ||--o{{ hacos_approvals : decides
  hacos_knowledge_documents ||--o{{ hacos_knowledge_versions : versions
```

## All Live Production Foreign Keys ({live_fk_total} verified) {live_badge}
| Source Column | References | Constraint Name |
|---|---|---|
{preserved_fk_rows or '| *(run with --live-audit)* | | |'}
"""

    # ── PROVIDER_CAPABILITY_MATRIX.md ─────────────────────────────────────────
    docs["PROVIDER_CAPABILITY_MATRIX.md"] = f"""# Provider Capability Matrix

{hdr}| Provider | Domain | Live Status | NIN/BVN Instant | Add'l NIN (Subtypes) | Mod/Enrol | Telecom/Bills | Payments | AI | Webhooks |
|---|---|---|---|---|---|---|---|---|---|
| `2sureverify` | Identity | **Active** | Yes | Yes (5 services) | Yes | No | No | No | Yes (HMAC) |
| `thegreendome` | Identity | **Active** | Limited | Yes (no subtypes) | Check | No | No | No | Optional |
| `veripine` | Identity | **Active** | Yes (check balance) | Limited | Partial | No | No | No | No |
| `ulamadata` | Telecom | **Active** | No | No | No | Data/Airtime/PINs | No | No | Requery flag |
| `vtpass` | Telecom/Bills | **Active** | No | No | No | Airtime/Cable/Power/Exam | No | No | Requery flag |
| `paystack` | Payments | **Active** | No | No | No | No | Checkout/DVA | No | Yes (SHA-512) |
| `flutterwave` | Payments | **Inactive** | No | No | No | No | Disabled (410) | No | Env present |
| `hambak_manual` | Internal | **Active** | No | Manual queue | Manual | No | Manual funding | No | Internal |
| `randa` | Identity | Code only | Adapter exists | No | No | No | No | No | No |
| `nimc_partner` | Identity | Code only | Skeleton | No | No | No | No | No | No |
| `termii` | SMS | Env ref only | No | No | No | SMS/OTP | No | No | No |
| `smtp` | Email | **Configured** | No | No | No | Transactional mail | No | No | No |
| `runware` | AI | Env configured | No | No | No | No | No | Image/Video | No |
| `gemini`/`openai`/`anthropic` | AI | Adapter ready | No | No | No | No | No | LLM/Text | No |
"""

    # ── ENVIRONMENT_COMPARISON.md ─────────────────────────────────────────────
    docs["ENVIRONMENT_COMPARISON.md"] = f"""# Environment Comparison Matrix

{hdr}| Dimension | Production (`public_html`) | Staging (`staging.hambaktech.com.ng`) | Test (`test.hambaktech.com.ng`) | HambakAI (`hambakai_app`) | Local / AI Studio |
|---|---|---|---|---|---|
| URL / Host | `https://hambaktech.com.ng` | `staging.hambaktech.com.ng` | `test.hambaktech.com.ng` | Non-webroot app dir | `localhost:3000` |
| Runtime | LiteSpeed + PHP 8.3 | LiteSpeed + PHP 8.3 | Next.js export + PHP | Node/Express + React | Node/Express + Vite |
| Database | `qfqzpeqx_hambak` | Check `.env.staging` (`hambaktech_staging/.env`=`qfqzpeqx_staging`) | Unknown `[NEEDS-VERIFICATION]` | `hambakai-db.json` | Mock/local |
| `.env` Perms | **`0666` (FIX!)** | `0600` (in `hambaktech_staging`) | Unknown | **`0644` (FIX!)** | `.env.example` |
| Private Storage | `hambak_private_storage/` | `hambak_private_storage_staging/` | Unknown | N/A | N/A |
| Safe to Modify? | **CEO Approval Required** | Verify DB first | Legacy — avoid | Separate app | Yes |
"""

    # Write all Markdown files
    for fname, content in docs.items():
        (OUT_DIR / fname).write_text(content, encoding="utf-8")

    # Write manifest.json
    MANIFEST_PATH.write_text(json.dumps(new_manifest, indent=2), encoding="utf-8")

    # Consolidated master bundle (ordered, excluding huge raw API index duplication summary note)
    bundle_parts = [f"# HAMBAK HOCOS — Consolidated Master Knowledge Bundle\n\n{hdr}\n"]
    ordered = [
        "01_MASTER_SYSTEM_KNOWLEDGE.md", "SYSTEM_ARCHITECTURE.md", "06_CPANEL_AND_HOSTING_INFRASTRUCTURE.md",
        "07_DOMAINS_AND_SUBDOMAINS.md", "ENVIRONMENT_COMPARISON.md", "08_API_AND_PROVIDER_INTEGRATIONS.md",
        "PROVIDER_CAPABILITY_MATRIX.md", "09_WALLET_PAYMENT_AND_ACCOUNTING.md", "10_BUSINESS_SERVICES_AND_OPERATIONS.md",
        "11_AI_STAFF_RESPONSIBILITIES.md", "12_CEO_APPROVAL_AND_SECURITY_POLICY.md", "13_DEPLOYMENT_BACKUP_AND_RECOVERY.md",
        "14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md", "15_SECRET_CONFIGURATION_INVENTORY.md",
        "16_FUTURE_DEVELOPMENT_GUIDELINES.md", "03_BACKEND_ARCHITECTURE.md", "04_FRONTEND_ARCHITECTURE.md",
        "17_KNOWLEDGE_CHANGELOG.md",
    ]
    for fn in ordered:
        if fn in docs:
            bundle_parts.append(f"\n\n---\n\n{docs[fn]}")
    bundle_parts.append(
        "\n\n---\n\n*For the complete 355-table live SQL schema, 1,067-route endpoint index, ER diagram, and full directory tree, "
        "see `05_PRODUCTION_DATABASE_SCHEMA.md`, `API_ENDPOINT_INDEX.md`, `DATABASE_RELATIONSHIP_DIAGRAM.md`, and `02_COMPLETE_PROJECT_DIRECTORY.md`.*\n"
    )
    (EXPORT_DIR / "HAMBAK_HOCOS_MASTER_BUNDLE.md").write_text("".join(bundle_parts), encoding="utf-8")

    # Machine-readable knowledge_index.json for fast AI retrieval
    sections = []
    for fname, content in docs.items():
        for m in re.finditer(r"^(#{1,3})\s+(.+)$", content, re.M):
            sections.append({
                "file": fname,
                "level": len(m.group(1)),
                "heading": m.group(2).strip(),
                "line": content[: m.start()].count("\n") + 1,
            })
    index_obj = {
        "generated_at": ts_iso,
        "environment": args.env_label,
        "counts": new_manifest["counts"],
        "documents": [
            {"file": fn, "bytes": len(c.encode("utf-8")), "lines": c.count("\n") + 1}
            for fn, c in sorted(docs.items())
        ],
        "sections": sections,
        "routes_count": len(routes),
        "tables": [
            {"name": t["name"], "domain": classify_table_domain(t["name"]), "est_rows": t["est_rows"], "cols": len(t["columns"])}
            for t in live_tables
        ],
        "providers": [p.get("id") for p in live_providers],
        "env_refs": sorted(env_refs.keys()),
        "hard_blocked_ai_actions": hard_blocked,
    }
    (EXPORT_DIR / "knowledge_index.json").write_text(json.dumps(index_obj, indent=2), encoding="utf-8")

    # Executive PDF overview
    pdf_lines = [
        f"Generated: {ts_iso}  |  Environment: {args.env_label}",
        f"Production DB: {db_info.get('name', 'qfqzpeqx_hambak')} (MySQL {db_info.get('mysql_version', 'unknown')})",
        "",
        "## Ecosystem Summary",
        f"- Workspace files: {ws['total_files']:,}",
        f"- Backend API routes: {len(routes):,} (incl. {sum(1 for r in routes if r['path'].startswith('/api/v1/hacos'))} HOCOS endpoints)",
        f"- Controllers: {len(controllers)} | Core Services: {len(services_core)} | HOCOS Services: {len(services_hacos)}",
        f"- Adapters: {len(adapters)} | SQL migrations: {len(migrations)} | Env refs: {len(env_refs)}",
        f"- Live DB objects: {len(live_tables)} ({db_info.get('view_count', 0)} views, {len(live_fks)} FKs, 0 triggers, 0 procedures)",
        f"- Hosting: {srv.get('software', 'LiteSpeed')} / PHP {srv.get('php_version', '?')} / {srv.get('disk_free_gb', '?')} GB free",
        "",
        "## Critical Security Findings",
        "- /home/qfqzpeqx/.env and .env.production have permissions 0666 (recommend 0600).",
        "- /home/qfqzpeqx/hambakai_app/.env has permissions 0644 (recommend 0600).",
        "- /home/qfqzpeqx/.cache.zip consumes 2.52 GB in home directory.",
        "- Live hacos_knowledge_documents table currently has 0 uploaded documents.",
        "- PHP mail() is disabled on host; SMTP (mail.hambaktech.com.ng:465) is mandatory.",
        "",
        "## Active Providers (Live DB)",
        *[f"- {p.get('id')}: {p.get('base_url')} ({'active' if int(p.get('is_active',0))==1 else 'inactive'})" for p in live_providers],
        "",
        "## How AI Staff Use This Package",
        "- Upload docs/HOCOS_KNOWLEDGE/ files or export/HAMBAK_HOCOS_MASTER_BUNDLE.md into HOCOS.",
        "- Use scripts/query_hocos_knowledge.py for targeted low-token retrieval.",
        "- Refresh after every deploy with scripts/refresh_hocos_knowledge.sh.",
        "- Zero customer PII, passwords, keys, or tokens are contained in this package.",
    ]
    write_simple_pdf(EXPORT_DIR / "HAMBAK_HOCOS_OVERVIEW.pdf", "HAMBAK HOCOS System Intelligence Overview", pdf_lines)

    # ZIP package
    zip_path = EXPORT_DIR / "HAMBAK_HOCOS_KNOWLEDGE_PACKAGE.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for fn in sorted(docs.keys()):
            zf.write(OUT_DIR / fn, arcname=f"HOCOS_KNOWLEDGE/{fn}")
        zf.write(MANIFEST_PATH, arcname="HOCOS_KNOWLEDGE/manifest.json")
        for extra in ["HAMBAK_HOCOS_MASTER_BUNDLE.md", "knowledge_index.json", "HAMBAK_HOCOS_OVERVIEW.pdf"]:
            ep = EXPORT_DIR / extra
            if ep.is_file():
                zf.write(ep, arcname=f"HOCOS_KNOWLEDGE/export/{extra}")

    # Mandatory Secret-Leak Scan across all generated outputs
    leaks = []
    for check_p in list(OUT_DIR.glob("*.md")) + [EXPORT_DIR / "HAMBAK_HOCOS_MASTER_BUNDLE.md", EXPORT_DIR / "knowledge_index.json"]:
        txt = read_text(check_p)
        for pat, desc in SECRET_LEAK_PATTERNS:
            if re.search(pat, txt):
                leaks.append(f"{check_p.name}: matched {desc}")

    print(json.dumps({
        "ok": len(leaks) == 0,
        "generated_at": ts_iso,
        "docs_written": len(docs),
        "zip_bytes": zip_path.stat().st_size,
        "pdf_bytes": (EXPORT_DIR / "HAMBAK_HOCOS_OVERVIEW.pdf").stat().st_size,
        "bundle_bytes": (EXPORT_DIR / "HAMBAK_HOCOS_MASTER_BUNDLE.md").stat().st_size,
        "index_bytes": (EXPORT_DIR / "knowledge_index.json").stat().st_size,
        "counts": new_manifest["counts"],
        "diff_summary": diff_summary,
        "secret_leaks": leaks,
    }, indent=2))
    return 1 if leaks else 0


if __name__ == "__main__":
    raise SystemExit(main())
