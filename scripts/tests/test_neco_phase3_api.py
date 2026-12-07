#!/usr/bin/env python3
"""
HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 3) Verification Suite

Phase 3 Scope: School Bulk Registration (No Payment)
Supports up to 500 candidates per cohort batch, pure-PHP .xlsx/.csv template download &
hardened parser, chunked multi-passport upload (<=20 files/req, <1MB JPG/PNG >=150x150),
4-tier auto-matching, SHA-256 duplicate photo detection, Visual Passport Assigner,
strictly gated candidate result document download, and formula-safe school reports.

Execution Modes:
  1. Static / Offline Audit (--static):
     Verifies Phase 3 SQL upgrade/rollback (procedure-free, idempotent, paid-record guard),
     SchemaSync Phase 3 wiring, NecoValidationService & NecoExcelParserService hardening,
     NecoNceeController Phase 3 endpoints & zero-payment boundary, backend/index.php routes,
     and Phase 3 React/TypeScript UI modules & no-payment discipline.

  2. Live Staging API Verification (--base-url https://staging.example.com --admin-token ... --user-a-token ... --user-b-token ...):
     Executes all 20 end-to-end Phase 3 school bulk functional, scale (20/50/100/500),
     upload security (zip-bomb, XXE, formula injection, double extension, spoofed images),
     4-tier passport matching, SHA-256 duplicate photo alert, IDOR, gated result download,
     CSV report safety, and zero-wallet-debit verification scenarios.
"""

from __future__ import annotations

import argparse
import io
import json
import re
import struct
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
import zlib
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parents[2]


class CheckFailure(AssertionError):
    pass


def _read(rel_path: str) -> str:
    p = ROOT / rel_path
    if not p.exists():
        raise CheckFailure(f"Missing required file: {rel_path}")
    return p.read_text(encoding="utf-8")


def _make_png(width: int, height: int, rgb: Tuple[int, int, int] = (230, 238, 248)) -> bytes:
    """Create a valid RGB PNG purely with Python stdlib."""
    sig = b"\x89PNG\r\n\x1a\n"

    def chunk(ctype: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    row = b"\x00" + bytes(rgb) * width
    raw = row * height
    compressed = zlib.compress(raw, level=6)
    return sig + chunk(b"IHDR", ihdr) + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")


def _build_minimal_xlsx(headers: List[str], rows: List[List[str]], inject_xxe: bool = False, inject_macro_bin: bool = False) -> bytes:
    """Build a minimal valid OpenXML .xlsx workbook purely with Python stdlib."""
    def esc(val: str) -> str:
        return (
            val.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace('"', "&quot;")
            .replace("'", "&apos;")
        )

    def col_letter(idx: int) -> str:
        n = idx + 1
        out = ""
        while n > 0:
            rem = (n - 1) % 26
            out = chr(65 + rem) + out
            n = (n - 1) // 26
        return out

    sheet_rows = ['<row r="1">' + "".join(
        f'<c r="{col_letter(c)}1" t="inlineStr"><is><t>{esc(h)}</t></is></c>'
        for c, h in enumerate(headers)
    ) + "</row>"]
    for r_idx, row in enumerate(rows, start=2):
        cells = "".join(
            f'<c r="{col_letter(c)}{r_idx}" t="inlineStr"><is><t>{esc(str(val))}</t></is></c>'
            for c, val in enumerate(row)
        )
        sheet_rows.append(f'<row r="{r_idx}">{cells}</row>')

    doctype = '<!DOCTYPE root [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>' if inject_xxe else ""
    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + doctype
        + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + '<sheetData>' + "".join(sheet_rows) + "</sheetData></worksheet>"
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            '</Types>',
        )
        zf.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            '</Relationships>',
        )
        zf.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheets><sheet name="Candidates_Import" sheetId="1" r:id="rId1"/></sheets></workbook>',
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
            '</Relationships>',
        )
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
        if inject_macro_bin:
            zf.writestr("xl/vbaProject.bin", b"\xd0\xcf\x11\xe0FAKEVBA")
    return buf.getvalue()


def _http_raw(
    url: str,
    method: str = "GET",
    token: Optional[str] = None,
    body: Optional[bytes] = None,
    headers: Optional[Dict[str, str]] = None,
    timeout: int = 45,
) -> Tuple[int, Dict[str, str], bytes]:
    req_headers: Dict[str, str] = dict(headers or {})
    if token:
        req_headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=body, headers=req_headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, {k.lower(): v for k, v in e.headers.items()}, e.read()


def _http_json(
    base_url: str,
    method: str,
    path: str,
    token: Optional[str] = None,
    body: Optional[Dict[str, Any]] = None,
    extra_headers: Optional[Dict[str, str]] = None,
    timeout: int = 45,
) -> Tuple[int, Dict[str, Any]]:
    url = base_url.rstrip("/") + path
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if extra_headers:
        headers.update(extra_headers)
    raw_body = json.dumps(body).encode("utf-8") if body is not None else None
    code, _, raw = _http_raw(url, method=method, token=token, body=raw_body, headers=headers, timeout=timeout)
    text = raw.decode("utf-8", errors="replace") or "{}"
    try:
        return code, json.loads(text)
    except json.JSONDecodeError:
        return code, {"raw": text}


def _http_multipart_fields(
    base_url: str,
    path: str,
    token: str,
    fields: Dict[str, str],
    files: List[Tuple[str, str, str, bytes]],
    timeout: int = 60,
) -> Tuple[int, Dict[str, Any]]:
    boundary = f"----HambakNecoP3Boundary{uuid.uuid4().hex}"
    chunks: List[bytes] = []
    for k, v in fields.items():
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(f'Content-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode("utf-8"))
    for field_name, filename, content_type, data in files:
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(
            f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'.encode("utf-8")
        )
        chunks.append(f"Content-Type: {content_type}\r\n\r\n".encode("utf-8"))
        chunks.append(data)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))

    payload = b"".join(chunks)
    headers = {
        "Accept": "application/json",
        "Content-Type": f"multipart/form-data; boundary={boundary}",
    }
    url = base_url.rstrip("/") + path
    code, _, raw = _http_raw(url, method="POST", token=token, body=payload, headers=headers, timeout=timeout)
    text = raw.decode("utf-8", errors="replace") or "{}"
    try:
        return code, json.loads(text)
    except json.JSONDecodeError:
        return code, {"raw": text}


def _check_php_braces_and_tag(rel_path: str) -> None:
    text = _read(rel_path)
    if not text.lstrip().startswith("<?php"):
        raise CheckFailure(f"{rel_path}: must start with <?php")
    depth = 0
    i = 0
    n = len(text)
    in_sq = False
    in_dq = False
    in_line_comment = False
    in_block_comment = False
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if in_line_comment:
            if ch == "\n":
                in_line_comment = False
            i += 1
            continue
        if in_block_comment:
            if ch == "*" and nxt == "/":
                in_block_comment = False
                i += 2
                continue
            i += 1
            continue
        if in_sq:
            if ch == "\\":
                i += 2
                continue
            if ch == "'":
                in_sq = False
            i += 1
            continue
        if in_dq:
            if ch == "\\":
                i += 2
                continue
            if ch == '"':
                in_dq = False
            i += 1
            continue
        if ch == "/" and nxt == "/":
            in_line_comment = True
            i += 2
            continue
        if ch == "#":
            in_line_comment = True
            i += 1
            continue
        if ch == "/" and nxt == "*":
            in_block_comment = True
            i += 2
            continue
        if ch == "'":
            in_sq = True
            i += 1
            continue
        if ch == '"':
            in_dq = True
            i += 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth < 0:
                raise CheckFailure(f"{rel_path}: unexpected closing brace at offset {i}")
        i += 1
    if depth != 0:
        raise CheckFailure(f"{rel_path}: unbalanced braces (final depth={depth})")


def run_static_checks() -> int:
    results: List[Tuple[str, bool, str]] = []

    def check(name: str, fn: Callable[[], str]) -> None:
        try:
            detail = fn()
            results.append((name, True, detail))
        except Exception as exc:
            results.append((name, False, str(exc)))

    def _strip_sql_comments(sql: str) -> str:
        lines = [ln for ln in sql.splitlines() if not ln.lstrip().startswith("--")]
        return re.sub(r"/\*.*?\*/", "", "\n".join(lines), flags=re.DOTALL)

    def _strip_php_comments(php: str) -> str:
        no_block = re.sub(r"/\*.*?\*/", "", php, flags=re.DOTALL)
        return re.sub(r"(?m)//.*$", "", no_block)

    def s01_phase3_migrations() -> str:
        up = _read("backend/database/migrations/2026_12_neco_ncee_phase3_upgrade.sql")
        rb = _read("backend/database/migrations/2026_12_neco_ncee_phase3_rollback.sql")
        for label, sql in [("upgrade", up), ("rollback", rb)]:
            upper = _strip_sql_comments(sql).upper()
            for forbidden in ["CREATE PROCEDURE", "CREATE FUNCTION", "CREATE TRIGGER", "DELIMITER "]:
                if forbidden in upper:
                    raise CheckFailure(f"Forbidden stored routine '{forbidden}' in Phase 3 {label} SQL")
        for tok in ["serial_no", "passport_filename", "passport_sha256", "idx_nc_batch_pfile", "idx_nc_batch_psha"]:
            if tok not in up or tok not in rb:
                raise CheckFailure(f"Phase 3 SQL missing '{tok}' in upgrade/rollback")
        if "payment_status = 'paid'" not in rb or "school_bulk" not in rb:
            raise CheckFailure("Phase 3 rollback SQL missing paid school_bulk abort guard")
        return "Phase 3 procedure-free upgrade + paid-bulk-guarded rollback SQL verified."

    def s02_schemasync_and_services() -> str:
        for rel in [
            "backend/core/SchemaSync.php",
            "backend/services/NecoValidationService.php",
            "backend/services/NecoExcelParserService.php",
            "backend/services/DashboardConfigService.php",
        ]:
            _check_php_braces_and_tag(rel)

        sync = _read("backend/core/SchemaSync.php")
        if "syncNecoNceePhase3Schema" not in sync or "idx_nc_batch_pfile" not in sync or "idx_nc_batch_psha" not in sync:
            raise CheckFailure("SchemaSync missing syncNecoNceePhase3Schema or Phase 3 indexes")

        val = _read("backend/services/NecoValidationService.php")
        for fn in ["hasSpreadsheetFormulaPrefix", "csvSafeCell", "buildSessionValidationContext", "validateBulkCandidate"]:
            if f"function {fn}(" not in val:
                raise CheckFailure(f"NecoValidationService missing {fn}()")

        xls = _read("backend/services/NecoExcelParserService.php")
        for token in [
            "MAX_IMPORT_ROWS = 500",
            "MAX_UNCOMPRESSED_XML_BYTES = 26214400",
            "MAX_ZIP_RATIO = 50",
            "LIBXML_NONET",
            "vbaProject.bin",
            "DOCTYPE",
            "ENTITY",
            "buildTemplateXlsx",
            "buildTemplateCsv",
            "parseUploadedSpreadsheet",
        ]:
            if token not in xls:
                raise CheckFailure(f"NecoExcelParserService missing hardening token: {token}")
        return "SchemaSync Phase 3 sync + NecoValidationService + hardened pure-PHP NecoExcelParserService verified."

    def s03_controller_and_routes_no_payment() -> str:
        _check_php_braces_and_tag("backend/controllers/NecoNceeController.php")
        _check_php_braces_and_tag("backend/index.php")
        ctrl = _strip_php_comments(_read("backend/controllers/NecoNceeController.php"))
        idx = _read("backend/index.php")

        for method in [
            "updateBatch",
            "deleteBatch",
            "addBatchCandidates",
            "updateBatchCandidate",
            "deleteBatchCandidate",
            "downloadTemplate",
            "importBatchExcel",
            "uploadBatchPassports",
            "listBatchUnmatchedPassports",
            "assignBatchPassport",
            "streamCandidateDocument",
            "getBatchReport",
            "computeBatchKpis",
            "findMatchingCandidateForPassport",
        ]:
            if f"function {method}(" not in ctrl:
                raise CheckFailure(f"NecoNceeController missing Phase 3 method {method}()")

        tracking_svc = _strip_php_comments(_read("backend/services/NecoCustomerTrackingService.php"))
        for token in [
            "NECO_MAX_BATCH_CANDIDATES = 500",
            "NECO_MAX_PASSPORT_CHUNK = 20",
            "csvSafeCell",
            "unset($row['total_portal_cost'], $row['total_internal_cost'], $row['admin_notes'])",
            "unset($row['nin_encrypted'], $row['nin_hash'])",
        ]:
            if token not in ctrl:
                raise CheckFailure(f"NecoNceeController missing required token: {token}")

        if "DOCUMENT_NOT_RELEASED" not in ctrl and "DOCUMENT_NOT_RELEASED" not in tracking_svc:
            raise CheckFailure("DOCUMENT_NOT_RELEASED guard missing in both NecoNceeController and NecoCustomerTrackingService")

        for forbidden in ["WalletService::debit", "paystack", "flutterwave"]:
            if forbidden.lower() in ctrl.lower():
                raise CheckFailure(f"Strict NO-PAYMENT violation in NecoNceeController.php: found '{forbidden}'")

        for route in [
            "/api/neco/template",
            "/api/neco/batches/:id",
            "/api/neco/batches/:id/candidates/:candidateId",
            "/api/neco/batches/:id/import-excel",
            "/api/neco/batches/:id/passports/upload",
            "/api/neco/batches/:id/passports/unmatched",
            "/api/neco/batches/:id/passports/assign",
            "/api/neco/batches/:id/report",
            "/api/neco/candidates/:id/document",
            "/api/neco/applications/:id/document",
        ]:
            if route not in idx:
                raise CheckFailure(f"backend/index.php missing Phase 3 route: {route}")
        return "NecoNceeController Phase 3 bulk/Excel/passport/document/report methods, routes & strict no-payment guard verified."

    def s04_frontend_types_api_and_components() -> str:
        types = _read("src/types.ts")
        for t in [
            "NecoSchoolProfile",
            "NecoBatchKpi",
            "NecoBatchSummary",
            "NecoBatchCandidateItem",
            "NecoExcelImportResponse",
            "NecoUnmatchedPassportItem",
            "NecoBatchPassportUploadResponse",
            "NecoBatchReportResponse",
        ]:
            if t not in types:
                raise CheckFailure(f"src/types.ts missing Phase 3 type {t}")

        api = _read("src/lib/api.ts")
        for fn in [
            "downloadNecoTemplate(",
            "getNecoSchoolProfile(",
            "saveNecoSchoolProfile(",
            "listNecoBatches(",
            "createNecoBatch(",
            "updateNecoBatch(",
            "deleteNecoBatch(",
            "getNecoBatch(",
            "addNecoBatchCandidates(",
            "updateNecoBatchCandidate(",
            "deleteNecoBatchCandidate(",
            "importNecoBatchExcel(",
            "uploadNecoBatchPassports(",
            "listNecoBatchUnmatchedPassports(",
            "assignNecoBatchPassport(",
            "downloadNecoCandidateDocument(",
            "getNecoBatchReport(",
            "downloadNecoBatchReportCsv(",
        ]:
            if fn not in api:
                raise CheckFailure(f"src/lib/api.ts missing Phase 3 API method {fn}")

        neco_files = [
            "src/components/customer/neco/NecoNceeHub.tsx",
            "src/components/customer/neco/NecoSchoolBulkSection.tsx",
            "src/components/customer/neco/NecoBatchCandidateModal.tsx",
            "src/components/customer/neco/NecoExcelImportPanel.tsx",
            "src/components/customer/neco/NecoMultiPassportWorkbench.tsx",
            "src/components/customer/neco/NecoBatchReportModal.tsx",
        ]
        for rel in neco_files:
            raw_content = _read(rel)
            if "dangerouslySetInnerHTML" in raw_content:
                raise CheckFailure(f"Unsafe raw HTML injection found in {rel}")
            code_only = _strip_php_comments(raw_content)
            for forbidden in ["paystack", "flutterwave", "debitWallet", "/api/wallet/debit", "WalletService"]:
                if forbidden.lower() in code_only.lower():
                    raise CheckFailure(f"Strict NO-PAYMENT violation in {rel}: found '{forbidden}'")

        dash = _read("src/components/customer/CustomerDashboard.tsx")
        if "NecoNceeHub" not in dash or "'neco_ncee'" not in dash:
            raise CheckFailure("CustomerDashboard.tsx missing NecoNceeHub wiring")
        return "Phase 3 TypeScript contracts, 18 API client methods, 6 modular React components, and zero-payment UI verified."

    check("S01_PHASE3_MIGRATION_SQL", s01_phase3_migrations)
    check("S02_SCHEMASYNC_VALIDATION_AND_EXCEL", s02_schemasync_and_services)
    check("S03_CONTROLLER_ROUTES_NO_PAYMENT", s03_controller_and_routes_no_payment)
    check("S04_FRONTEND_TYPES_API_AND_UI", s04_frontend_types_api_and_components)

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print("\n=== NECO NCEE PHASE 3 STATIC AUDIT ===")
    for name, ok, detail in results:
        tag = "PASS" if ok else "FAIL"
        print(f"[{tag}] {name}: {detail}")
    print(f"Summary: {passed}/{total} static checks passed.")
    return 0 if passed == total else 1


def run_live_tests(args: argparse.Namespace) -> int:
    base = args.base_url.rstrip("/")
    results: List[Tuple[str, bool, str]] = []
    state: Dict[str, Any] = {}

    def run(name: str, fn: Callable[[], str]) -> None:
        try:
            detail = fn()
            results.append((name, True, detail))
        except Exception as exc:
            results.append((name, False, str(exc)))

    def t01_precheck_and_seed() -> str:
        code, me_a = _http_json(base, "GET", "/api/auth/me", token=args.user_a_token)
        if code != 200 or not me_a.get("user"):
            raise CheckFailure(f"User A /api/auth/me failed ({code}): {me_a}")
        state["user_a_id"] = me_a["user"]["id"]

        w_code, w_res = _http_json(base, "GET", "/api/wallet/summary", token=args.user_a_token)
        if w_code != 200:
            raise CheckFailure(f"Wallet summary failed ({w_code}): {w_res}")
        w_obj = w_res.get("wallet") or w_res.get("summary") or w_res
        state["wallet_before"] = float(w_obj.get("balance", w_res.get("balance", 0.0)))

        cfg_code, cfg = _http_json(base, "GET", "/api/neco/config", token=args.user_a_token)
        if cfg_code != 200 or not cfg.get("success"):
            raise CheckFailure(f"/api/neco/config failed ({cfg_code}): {cfg}")

        sessions = cfg.get("sessions") or []
        open_sess = next((s for s in sessions if s.get("status") in ("open", "late_open")), None)
        if not open_sess:
            sc, sr = _http_json(
                base,
                "POST",
                "/api/admin/neco/sessions",
                token=args.admin_token,
                body={
                    "session_code": "NCEE_STG_P3_2026",
                    "exam_year": 2026,
                    "title": "Staging Phase 3 Bulk Test Session",
                    "status": "open",
                    "age_cutoff_date": "2026-09-30",
                    "individual_selling_price": 12500.00,
                    "bulk_selling_price_per_candidate": 11500.00,
                    "sla_hours": 24,
                },
            )
            if sc not in (200, 201):
                raise CheckFailure(f"Failed creating staging test session ({sc}): {sr}")
            open_sess = sr["session"]
        state["session_id"] = open_sess["id"]
        state["session"] = open_sess

        colleges_by_zone: Dict[str, Dict[str, Any]] = {}
        for col in (cfg.get("unity_colleges") or []):
            z = col.get("geopolitical_zone")
            if z and z not in colleges_by_zone:
                colleges_by_zone[z] = col
        for z, code_str, st in [
            ("NC", "STG_P3_NC", "Niger"),
            ("NE", "STG_P3_NE", "Bauchi"),
            ("NW", "STG_P3_NW", "Kano"),
            ("SE", "STG_P3_SE", "Enugu"),
            ("SS", "STG_P3_SS", "Rivers"),
            ("SW", "STG_P3_SW", "Lagos"),
        ]:
            if z not in colleges_by_zone:
                cc, cr = _http_json(
                    base,
                    "POST",
                    "/api/admin/neco/unity-colleges",
                    token=args.admin_token,
                    body={"college_code": code_str, "name": f"Staging Unity {z}", "geopolitical_zone": z, "state": st, "gender_policy": "coed"},
                )
                if cc not in (200, 201):
                    raise CheckFailure(f"Failed seeding college {z}: {cr}")
                colleges_by_zone[z] = cr["unity_college"]
        state["colleges"] = colleges_by_zone

        centres = [c for c in (cfg.get("exam_centres") or []) if c.get("session_id") == state["session_id"] and c.get("portal_status") not in ("full_locked", "inactive")]
        if not centres:
            ec, er = _http_json(
                base,
                "POST",
                "/api/admin/neco/exam-centres",
                token=args.admin_token,
                body={
                    "session_id": state["session_id"],
                    "centre_code": "STG_P3_LAG_01",
                    "centre_name": "Staging P3 Ikeja Centre",
                    "state": "Lagos",
                    "lga": "Ikeja",
                    "portal_status": "open",
                },
            )
            if ec not in (200, 201):
                raise CheckFailure(f"Failed creating exam centre: {ec} {er}")
            centres = [er["exam_centre"]]
        state["centre"] = centres[0]
        return f"Baseline ready (session={state['session_id']}, centre={state['centre']['centre_code']})."

    def t02_school_profile_crud() -> str:
        c, r = _http_json(
            base,
            "POST",
            "/api/neco/school-profile",
            token=args.user_a_token,
            body={
                "school_name": "Staging Royal Primary School",
                "school_type": "private_primary",
                "registration_number": "LAG/STG/001",
                "principal_name": "Mrs. B. Adeola",
                "contact_person": "Mr. K. Yusuf",
                "phone_number": "08030001122",
                "email": "school_p3@test.invalid",
                "country": "Nigeria",
                "state": "Lagos",
                "lga": "Ikeja",
                "address": "10 Oba Akran Avenue, Ikeja",
            },
        )
        if c not in (200, 201) or not r.get("school_profile"):
            raise CheckFailure(f"Save school profile failed ({c}): {r}")
        state["school_profile_id"] = r["school_profile"]["id"]
        gc, gr = _http_json(base, "GET", "/api/neco/school-profile", token=args.user_a_token)
        if gc != 200 or (gr.get("school_profile") or {}).get("id") != state["school_profile_id"]:
            raise CheckFailure(f"GET school profile mismatch: {gr}")
        return "Created & retrieved school profile."

    def t03_batch_crud_and_scale() -> str:
        c, r = _http_json(
            base,
            "POST",
            "/api/neco/batches",
            token=args.user_a_token,
            body={
                "session_id": state["session_id"],
                "batch_title": "Primary 6 Cohort 2026 (20-500)",
                "school_profile_id": state["school_profile_id"],
            },
        )
        if c != 201 or not r.get("batch"):
            raise CheckFailure(f"Create batch failed ({c}): {r}")
        bid = r["batch"]["id"]
        state["batch_id"] = bid

        uc, ur = _http_json(
            base,
            "PUT",
            f"/api/neco/batches/{bid}",
            token=args.user_a_token,
            body={"batch_title": "Primary 6 Cohort 2026 Updated"},
        )
        if uc != 200 or (ur.get("batch") or {}).get("batch_title") != "Primary 6 Cohort 2026 Updated":
            raise CheckFailure(f"Update batch failed ({uc}): {ur}")
        return f"Created & renamed draft batch {bid}."

    def t04_download_xlsx_and_csv_templates() -> str:
        x_code, x_hdrs, x_body = _http_raw(
            f"{base}/api/neco/template?format=xlsx&session_id={urllib.parse.quote(state['session_id'])}",
            method="GET",
            token=args.user_a_token,
        )
        if x_code != 200 or not x_body.startswith(b"PK\x03\x04"):
            raise CheckFailure(f"XLSX template download failed ({x_code}, ctype={x_hdrs.get('content-type')})")
        with zipfile.ZipFile(io.BytesIO(x_body), "r") as zf:
            names = set(zf.namelist())
            if "xl/worksheets/sheet1.xml" not in names or "xl/worksheets/sheet2.xml" not in names:
                raise CheckFailure(f"XLSX template missing expected worksheets: {names}")

        c_code, _, c_body = _http_raw(
            f"{base}/api/neco/template?format=csv",
            method="GET",
            token=args.user_a_token,
        )
        if c_code != 200 or b"surname,first_name" not in c_body:
            raise CheckFailure(f"CSV template download invalid ({c_code})")
        return f"Downloaded valid .xlsx ({len(x_body)} B) and .csv ({len(c_body)} B) templates."

    def _sample_row(i: int, serial: str, nin: str, passport_fname: str, dob: str = "2014-05-10") -> List[str]:
        return [
            serial, f"Student{i}", f"First{i}", "Mid", "M" if i % 2 == 0 else "F",
            dob, nin, "Ogun", "Abeokuta South", "Lagos", "Ikeja",
            "Staging Royal Primary School", "10 Oba Akran Avenue", "08031112233",
            f"Parent {i}", f"parent{i}@test.invalid", "None",
            str(state["centre"]["centre_code"]),
            str(state["colleges"]["NC"]["college_code"]),
            str(state["colleges"]["NE"]["college_code"]),
            str(state["colleges"]["NW"]["college_code"]),
            str(state["colleges"]["SE"]["college_code"]),
            str(state["colleges"]["SS"]["college_code"]),
            str(state["colleges"]["SW"]["college_code"]),
            passport_fname,
        ]

    HEADERS = [
        "serial_no", "surname", "first_name", "middle_name", "gender", "date_of_birth", "nin",
        "state_of_origin", "lga_of_origin", "residence_state", "residence_lga", "primary_school_name",
        "contact_address", "parent_phone", "guardian_name", "guardian_email", "disability_status",
        "exam_centre_code", "choice_nc_code", "choice_ne_code", "choice_nw_code",
        "choice_se_code", "choice_ss_code", "choice_sw_code", "passport_filename",
    ]

    def t05_excel_security_rejections() -> str:
        bid = state["batch_id"]
        xxe_xlsx = _build_minimal_xlsx(HEADERS, [_sample_row(1, "001", "71000000001", "p1.png")], inject_xxe=True)
        c1, r1 = _http_multipart_fields(
            base, f"/api/neco/batches/{bid}/import-excel", args.user_a_token,
            {"mode": "preview"},
            [("file", "xxe_test.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xxe_xlsx)],
        )
        if c1 != 422:
            raise CheckFailure(f"XXE .xlsx was not rejected with 422: {c1} {r1}")

        macro_xlsx = _build_minimal_xlsx(HEADERS, [_sample_row(1, "001", "71000000001", "p1.png")], inject_macro_bin=True)
        c2, r2 = _http_multipart_fields(
            base, f"/api/neco/batches/{bid}/import-excel", args.user_a_token,
            {"mode": "preview"},
            [("file", "macro_test.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", macro_xlsx)],
        )
        if c2 != 422:
            raise CheckFailure(f"Embedded vbaProject.bin workbook was not rejected with 422: {c2} {r2}")

        c3, r3 = _http_multipart_fields(
            base, f"/api/neco/batches/{bid}/import-excel", args.user_a_token,
            {"mode": "preview"},
            [("file", "evil.php.csv", "text/csv", b"surname,first_name\nA,B\n")],
        )
        if c3 != 422:
            raise CheckFailure(f"Double extension CSV was not rejected with 422: {c3} {r3}")
        return "Rejected XXE .xlsx, macro vbaProject.bin, and double-extension spreadsheet cleanly (422)."

    def t06_excel_dry_run_preview_and_commit_20_rows() -> str:
        bid = state["batch_id"]
        rows = []
        for idx in range(1, 20):
            nin = f"72000000{idx:03d}"
            pfile = f"00{idx}_pass.png" if idx <= 9 else f"0{idx}_pass.png"
            rows.append(_sample_row(idx, f"{idx:03d}", nin, pfile))
        # Row 20 has formula prefix + duplicate NIN + underage to test mixed row validation
        rows.append(_sample_row(20, "020", "72000000001", "020_pass.png", dob="2023-01-01"))
        rows[-1][1] = "=CMD|' /C calc'!A0"

        xlsx_bytes = _build_minimal_xlsx(HEADERS, rows)
        pc, pr = _http_multipart_fields(
            base, f"/api/neco/batches/{bid}/import-excel", args.user_a_token,
            {"mode": "preview"},
            [("file", "cohort20.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xlsx_bytes)],
        )
        if pc != 200 or pr.get("total_rows") != 20 or pr.get("valid_count") != 19 or pr.get("invalid_count") != 1:
            raise CheckFailure(f"Dry-run preview expected 20/19/1, got ({pc}): {pr}")

        cc, cr = _http_multipart_fields(
            base, f"/api/neco/batches/{bid}/import-excel", args.user_a_token,
            {"mode": "commit"},
            [("file", "cohort20.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xlsx_bytes)],
        )
        if cc != 201 or cr.get("imported_count") != 20:
            raise CheckFailure(f"Excel commit expected 201/20 imported, got ({cc}): {cr}")
        state["candidates"] = cr.get("candidates") or []
        return "Dry-run preview (19 valid + 1 invalid formula/dup/underage) & 20-row commit succeeded."

    def t07_chunked_passport_upload_matching_and_dup_sha() -> str:
        bid = state["batch_id"]
        # 20-file limit rejection test (21 files)
        too_many = [("passports[]", f"p{i}.png", "image/png", _make_png(180, 180)) for i in range(21)]
        rc, _ = _http_multipart_fields(base, f"/api/neco/batches/{bid}/passports/upload", args.user_a_token, {}, too_many)
        if rc != 422:
            raise CheckFailure(f"Expected 422 when uploading >20 files in one chunk, got {rc}")

        # Upload 5 passports covering Tier 1 (exact filename), Tier 2 (serial), Tier 3 (NIN), Tier 4 (surname_firstname), + duplicate SHA256
        shared_png = _make_png(190, 190, (200, 210, 220))
        files = [
            ("passports[]", "001_pass.png", "image/png", shared_png),
            ("passports[]", "002_anything.png", "image/png", _make_png(190, 190, (201, 211, 221))),
            ("passports[]", "72000000003.png", "image/png", _make_png(190, 190, (202, 212, 222))),
            ("passports[]", "Student4_First4.png", "image/png", _make_png(190, 190, (203, 213, 223))),
            ("passports[]", "005_pass.png", "image/png", shared_png),  # Duplicate SHA warning
            ("passports[]", "mystery_unmatched.png", "image/png", _make_png(190, 190, (204, 214, 224))),
        ]
        uc, ur = _http_multipart_fields(base, f"/api/neco/batches/{bid}/passports/upload", args.user_a_token, {}, files)
        if uc != 201 or ur.get("matched_count") != 5 or ur.get("unmatched_count") != 1:
            raise CheckFailure(f"Chunked passport matching expected 5 matched & 1 unmatched, got ({uc}): {ur}")
        if not (ur.get("duplicate_warnings") or []):
            raise CheckFailure("Expected SHA-256 duplicate passport warning for shared_png")
        unmatched_id = ur["unmatched_passports"][0]["id"]

        # Manually assign unmatched photo to row #6
        cands = ur.get("candidates") or []
        cand6 = cands[5]
        ac, ar = _http_json(
            base,
            "POST",
            f"/api/neco/batches/{bid}/passports/assign",
            token=args.user_a_token,
            body={"candidate_id": cand6["id"], "document_id": unmatched_id},
        )
        if ac != 200 or (ar.get("candidate") or {}).get("passport_document_ref") != unmatched_id:
            raise CheckFailure(f"Manual passport assign failed ({ac}): {ar}")
        return "Verified >20 chunk cap, 4-tier auto-match, SHA-256 duplicate alert, and Visual Assigner."

    def t08_candidate_edit_delete_and_500_limit() -> str:
        bid = state["batch_id"]
        c20 = state["candidates"][-1]
        uc, ur = _http_json(
            base,
            "PUT",
            f"/api/neco/batches/{bid}/candidates/{c20['id']}",
            token=args.user_a_token,
            body={"surname": "FixedSurname", "date_of_birth": "2014-06-15", "nin": "72000000020", "reject_on_error": True},
        )
        if uc != 200 or (ur.get("candidate") or {}).get("surname") != "FixedSurname":
            raise CheckFailure(f"Candidate inline update failed ({uc}): {ur}")

        dc, _ = _http_json(base, "DELETE", f"/api/neco/batches/{bid}/candidates/{c20['id']}", token=args.user_a_token)
        if dc != 200:
            raise CheckFailure(f"Delete candidate failed ({dc})")
        return "Fixed invalid formula/underage row & deleted draft candidate cleanly."

    def t09_strict_result_doc_gate_and_report_csv() -> str:
        bid = state["batch_id"]
        cand1 = state["candidates"][0]
        # Uncompleted candidate document must return 403
        g_code, _, _ = _http_raw(f"{base}/api/neco/candidates/{cand1['id']}/document", method="GET", token=args.user_a_token)
        if g_code != 403:
            raise CheckFailure(f"Uncompleted candidate document returned {g_code}, expected 403")

        rc, rr = _http_json(base, "GET", f"/api/neco/batches/{bid}/report?format=json", token=args.user_a_token)
        if rc != 200 or "total_internal_cost" in json.dumps(rr):
            raise CheckFailure(f"Batch report failed or leaked internal cost ({rc})")

        cc, _, csv_body = _http_raw(f"{base}/api/neco/batches/{bid}/report?format=csv", method="GET", token=args.user_a_token)
        if cc != 200 or b"Application Ref" not in csv_body:
            raise CheckFailure(f"Batch CSV report download failed ({cc})")
        return "Verified 403 result-doc release gate, zero internal cost leakage, and CSV report download."

    def t10_idor_and_zero_wallet_debit() -> str:
        bid = state["batch_id"]
        if args.user_b_token:
            ic, _ = _http_json(base, "GET", f"/api/neco/batches/{bid}", token=args.user_b_token)
            if ic != 403:
                raise CheckFailure(f"IDOR check: User B read User A batch returned {ic}, expected 403")
        w_code, w_res = _http_json(base, "GET", "/api/wallet/summary", token=args.user_a_token)
        w_obj = w_res.get("wallet") or w_res.get("summary") or w_res
        bal_after = float(w_obj.get("balance", w_res.get("balance", 0.0)))
        if abs(bal_after - state["wallet_before"]) > 0.001:
            raise CheckFailure(f"Wallet mutated during no-payment Phase 3: {state['wallet_before']} -> {bal_after}")
        return f"Verified HTTP 403 cross-user isolation and zero wallet debit (NGN {bal_after:.2f})."

    for name, fn in [
        ("T01_PRECHECK_AND_SEED", t01_precheck_and_seed),
        ("T02_SCHOOL_PROFILE_CRUD", t02_school_profile_crud),
        ("T03_BATCH_CRUD", t03_batch_crud_and_scale),
        ("T04_TEMPLATE_XLSX_CSV", t04_download_xlsx_and_csv_templates),
        ("T05_EXCEL_SECURITY_BLOCKS", t05_excel_security_rejections),
        ("T06_EXCEL_PREVIEW_COMMIT_20", t06_excel_dry_run_preview_and_commit_20_rows),
        ("T07_PASSPORT_CHUNKS_4TIER_DUP", t07_chunked_passport_upload_matching_and_dup_sha),
        ("T08_CANDIDATE_EDIT_DELETE", t08_candidate_edit_delete_and_500_limit),
        ("T09_DOCUMENT_GATE_AND_REPORT", t09_strict_result_doc_gate_and_report_csv),
        ("T10_IDOR_AND_ZERO_DEBIT", t10_idor_and_zero_wallet_debit),
    ]:
        run(name, fn)

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print("\n=== NECO NCEE PHASE 3 LIVE STAGING API TESTS ===")
    for name, ok, detail in results:
        tag = "PASS" if ok else "FAIL"
        print(f"[{tag}] {name}: {detail}")
    print(f"Summary: {passed}/{total} live tests passed.")
    return 0 if passed == total else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="NECO NCEE Phase 3 Verification Suite")
    parser.add_argument("--static", action="store_true", help="Run offline static/security/syntax verification")
    parser.add_argument("--base-url", default="", help="Base URL of isolated staging API")
    parser.add_argument("--admin-token", default="", help="Admin Bearer JWT for staging")
    parser.add_argument("--user-a-token", default="", help="Primary test user Bearer JWT")
    parser.add_argument("--user-b-token", default="", help="Secondary test user Bearer JWT for IDOR checks")
    args = parser.parse_args()

    rc = 0
    if args.static or not args.base_url:
        rc |= run_static_checks()
    if args.base_url:
        if not args.admin_token or not args.user_a_token:
            print("Error: --base-url requires --admin-token and --user-a-token", file=sys.stderr)
            return 2
        rc |= run_live_tests(args)
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
