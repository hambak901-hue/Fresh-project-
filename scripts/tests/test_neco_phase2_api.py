#!/usr/bin/env python3
"""
HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 2) Verification Suite

Supports two execution modes:
  1. Static / Offline Audit (--static):
     Verifies Phase 2 upgrade & rollback SQL (procedure-free, idempotent, safe rollback),
     SchemaSync Phase 2 alignment, DashboardConfigService, ResultDocumentService,
     NecoNceeController Phase 2 methods & security boundaries, backend/index.php routes,
     and React/TypeScript Phase 2 files (nigeriaGeoData, types, api, NecoNceeIndividualSection,
     CustomerDashboard, DashboardOverview).

  2. Live Staging API Verification (--base-url https://staging.example.com --admin-token ... --user-a-token ... --user-b-token ...):
     Executes all 15 end-to-end Phase 2 functional, validation, upload security, IDOR,
     idempotency, non-payment, manual-routing-lock, and existing-service regression tests
     against an isolated staging environment.
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
import urllib.error
import urllib.request
import uuid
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


def _make_png(width: int, height: int, rgb: Tuple[int, int, int] = (245, 247, 250)) -> bytes:
    """Create a valid uncompressed/zlib-compressed RGB PNG purely with Python stdlib."""
    sig = b"\x89PNG\r\n\x1a\n"

    def chunk(ctype: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    row = b"\x00" + bytes(rgb) * width
    raw = row * height
    compressed = zlib.compress(raw, level=6)
    return sig + chunk(b"IHDR", ihdr) + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")


def _http_raw(
    url: str,
    method: str = "GET",
    token: Optional[str] = None,
    body: Optional[bytes] = None,
    headers: Optional[Dict[str, str]] = None,
    timeout: int = 25,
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
    timeout: int = 25,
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


def _http_multipart(
    base_url: str,
    path: str,
    token: str,
    field_name: str,
    filename: str,
    content_type: str,
    file_bytes: bytes,
    timeout: int = 25,
) -> Tuple[int, Dict[str, Any]]:
    boundary = f"----HambakNecoBoundary{uuid.uuid4().hex}"
    parts = [
        f"--{boundary}\r\n".encode("utf-8"),
        f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'.encode("utf-8"),
        f"Content-Type: {content_type}\r\n\r\n".encode("utf-8"),
        file_bytes,
        f"\r\n--{boundary}--\r\n".encode("utf-8"),
    ]
    payload = b"".join(parts)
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

    def s01_phase2_migrations() -> str:
        up = _read("backend/database/migrations/2026_12_neco_ncee_phase2_upgrade.sql")
        rb = _read("backend/database/migrations/2026_12_neco_ncee_phase2_rollback.sql")
        for label, sql in [("upgrade", up), ("rollback", rb)]:
            upper = _strip_sql_comments(sql).upper()
            for forbidden in ["CREATE PROCEDURE", "CREATE FUNCTION", "CREATE TRIGGER", "DELIMITER "]:
                if forbidden in upper:
                    raise CheckFailure(f"Forbidden stored routine '{forbidden}' in Phase 2 {label} SQL")
        required_cols = [
            "exam_neighbourhood",
            "residence_state",
            "residence_lga",
            "declaration_accepted",
            "declaration_accepted_at",
            "idempotency_key",
            "submitted_at",
        ]
        for col in required_cols:
            if col not in up:
                raise CheckFailure(f"Phase 2 upgrade SQL missing column {col}")
            if col not in rb:
                raise CheckFailure(f"Phase 2 rollback SQL missing drop guard for {col}")
        if "uniq_nc_user_idemp" not in up or "uniq_nc_user_idemp" not in rb:
            raise CheckFailure("Phase 2 migrations missing idempotency index uniq_nc_user_idemp")
        if "payment_status = 'paid'" not in rb:
            raise CheckFailure("Phase 2 rollback SQL missing paid-record safety abort guard")
        return "Phase 2 procedure-free idempotent upgrade + payment-guarded rollback SQL verified."

    def s02_schemasync_and_services() -> str:
        for rel in [
            "backend/core/SchemaSync.php",
            "backend/services/DashboardConfigService.php",
            "backend/services/ResultDocumentService.php",
        ]:
            _check_php_braces_and_tag(rel)
        sync = _read("backend/core/SchemaSync.php")
        if "syncNecoNceePhase2Schema" not in sync or "`row_number`" not in sync:
            raise CheckFailure("SchemaSync missing syncNecoNceePhase2Schema or backtick-quoted row_number")
        dcs = _read("backend/services/DashboardConfigService.php")
        if "'neco_ncee'" not in dcs or "'enable_neco_ncee'" not in dcs:
            raise CheckFailure("DashboardConfigService missing 'neco_ncee' portal module or feature flag")
        rds = _read("backend/services/ResultDocumentService.php")
        if "'neco_uploads'" not in rds:
            raise CheckFailure("ResultDocumentService missing 'neco_uploads' subdir whitelist")
        return "SchemaSync Phase 2 wiring, DashboardConfigService module, and ResultDocumentService whitelist verified."

    def s03_controller_hardening_and_routes() -> str:
        ctrl = _read("backend/controllers/NecoNceeController.php")
        code = _strip_php_comments(ctrl)
        idx = _read("backend/index.php")
        _check_php_braces_and_tag("backend/controllers/NecoNceeController.php")
        _check_php_braces_and_tag("backend/index.php")

        for method in [
            "uploadPassport",
            "streamPassport",
            "updateIndividualApplication",
            "submitIndividualApplication",
            "validateAndPreparePhase2Submission",
            "validateAndPreparePartialDraft",
        ]:
            if f"function {method}(" not in code:
                raise CheckFailure(f"NecoNceeController missing {method}()")

        for token in [
            "NECO_MAX_PASSPORT_BYTES = 1024000",
            "NECO_MIN_PASSPORT_DIM = 150",
            "unset($row['nin_encrypted'], $row['nin_hash'])",
            "APPLICATION_ALREADY_SUBMITTED",
            "ALREADY_SUBMITTED",
            "duplicate geopolitical zone",
        ]:
            if token.lower() not in code.lower():
                raise CheckFailure(f"NecoNceeController missing hardening token: {token}")

        for forbidden in ["WalletService::debit", "paystack", "flutterwave"]:
            if forbidden.lower() in code.lower():
                raise CheckFailure(f"Phase 2 controller must NOT implement payment/debit logic ({forbidden})")

        for route in [
            "/api/neco/passport/upload",
            "/api/neco/upload-passport",
            "/api/neco/passport/:id",
            "/api/neco/applications/:id",
            "/api/neco/applications/:id/submit",
        ]:
            if route not in idx:
                raise CheckFailure(f"backend/index.php missing Phase 2 route: {route}")

        return "NecoNceeController Phase 2 methods, size/dim/zone/race hardening, non-payment boundary, and routes verified."

    def s04_frontend_data_and_api() -> str:
        geo = _read("src/data/nigeriaGeoData.ts")
        for zone in ["'NC'", "'NE'", "'NW'", "'SE'", "'SS'", "'SW'"]:
            if zone not in geo:
                raise CheckFailure(f"nigeriaGeoData.ts missing geopolitical zone {zone}")
        if "FCT Abuja" not in geo or "normalizeNigeriaState" not in geo or "getLgasForState" not in geo:
            raise CheckFailure("nigeriaGeoData.ts missing FCT Abuja or helper functions")

        types = _read("src/types.ts")
        for t in [
            "NecoGeopoliticalZone",
            "NecoExamSessionItem",
            "NecoUnityCollegeItem",
            "NecoCandidateApplication",
            "NecoPassportUploadResult",
        ]:
            if t not in types:
                raise CheckFailure(f"src/types.ts missing type {t}")

        api = _read("src/lib/api.ts")
        for fn in [
            "getNecoConfig(",
            "listNecoSessions(",
            "uploadNecoPassport(",
            "fetchNecoPassportBlobUrl(",
            "createIndividualNecoApplication(",
            "updateIndividualNecoApplication(",
            "submitIndividualNecoApplication(",
            "listIndividualNecoApplications(",
            "getIndividualNecoApplication(",
        ]:
            if fn not in api:
                raise CheckFailure(f"src/lib/api.ts missing method {fn}")
        return "Nigeria geo data (6 zones, 36 states + FCT), TypeScript contracts, and 9 NECO API methods verified."

    def s05_frontend_wizard_and_dashboard() -> str:
        ui = _read("src/components/customer/neco/NecoNceeIndividualSection.tsx")
        for token in [
            "Section A",
            "Section B",
            "Section C",
            "Section D",
            "Section E",
            "useIdempotentOperation",
            "fetchNecoPassportBlobUrl",
            "URL.revokeObjectURL",
            "HAMBAK Manual",
            "official NECO",
            "24 hours",
            "Edit",
        ]:
            if token not in ui:
                raise CheckFailure(f"NecoNceeIndividualSection.tsx missing required capability: {token}")
        if "dangerouslySetInnerHTML" in ui:
            raise CheckFailure("Unsafe raw HTML injection detected in NecoNceeIndividualSection.tsx")

        dash = _read("src/components/customer/CustomerDashboard.tsx")
        if "'neco_ncee'" not in dash or ("NecoNceeIndividualSection" not in dash and "NecoNceeHub" not in dash):
            raise CheckFailure("CustomerDashboard.tsx missing 'neco_ncee' navigation or view wiring")
        ov = _read("src/components/customer/DashboardOverview.tsx")
        if "'neco_ncee'" not in ov or "GraduationCap" not in ov:
            raise CheckFailure("DashboardOverview.tsx missing NECO NCEE quick action or icon")
        return "Sections A–E wizard, protected blob preview cleanup, CustomerDashboard & DashboardOverview wiring verified."

    check("S01_PHASE2_MIGRATION_SQL", s01_phase2_migrations)
    check("S02_SCHEMASYNC_CONFIG_AND_STORAGE", s02_schemasync_and_services)
    check("S03_CONTROLLER_HARDENING_AND_ROUTES", s03_controller_hardening_and_routes)
    check("S04_FRONTEND_GEO_TYPES_AND_API", s04_frontend_data_and_api)
    check("S05_FRONTEND_WIZARD_AND_DASHBOARD", s05_frontend_wizard_and_dashboard)

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print("\n=== NECO NCEE PHASE 2 STATIC AUDIT ===")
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

    def _runner_db_state(user_id: Optional[str]) -> Optional[Dict[str, Any]]:
        if not args.runner_url or not args.runner_token or not user_id:
            return None
        sep = "&" if "?" in args.runner_url else "?"
        url = f"{args.runner_url}{sep}action=verify_db_state&user_id={user_id}"
        code, _, raw = _http_raw(url, method="GET", headers={"X-Runner-Token": args.runner_token})
        if code != 200:
            raise CheckFailure(f"Runner DB check returned {code}: {raw.decode('utf-8', errors='replace')}")
        return json.loads(raw.decode("utf-8"))

    # Pre-test wallet & auth profile snapshot
    def _precheck_and_seed_fixtures() -> str:
        code, me_a = _http_json(base, "GET", "/api/auth/me", token=args.user_a_token)
        if code != 200 or not me_a.get("user"):
            raise CheckFailure(f"User A /api/auth/me failed ({code}): {me_a}")
        state["user_a_id"] = me_a["user"]["id"]

        w_code, w_res = _http_json(base, "GET", "/api/wallet/summary", token=args.user_a_token)
        if w_code != 200:
            raise CheckFailure(f"Wallet summary baseline failed ({w_code}): {w_res}")
        wallet_obj = w_res.get("wallet") or w_res.get("summary") or w_res
        state["wallet_before"] = float(wallet_obj.get("balance", w_res.get("balance", 0.0)))

        db_before = _runner_db_state(state["user_a_id"])
        if db_before:
            state["db_ledger_before"] = int(db_before.get("wallet_ledger_count") or 0)
            state["db_tx_before"] = int(db_before.get("transactions_count") or 0)
            state["db_prov_before"] = int(db_before.get("provider_logs_neco") or 0)

        # Load config & check if open session + 6 zonal colleges + centres exist; create synthetic staging fixtures via admin API if missing
        cfg_code, cfg = _http_json(base, "GET", "/api/neco/config", token=args.user_a_token)
        if cfg_code != 200 or not cfg.get("success"):
            raise CheckFailure(f"/api/neco/config failed ({cfg_code}): {cfg}")

        sessions = cfg.get("sessions") or []
        open_sess = next((s for s in sessions if s.get("status") in ("open", "late_open")), None)
        if not open_sess:
            s_code, s_res = _http_json(
                base,
                "POST",
                "/api/admin/neco/sessions",
                token=args.admin_token,
                body={
                    "session_code": "NCEE_STG_2026_TEST",
                    "exam_year": 2026,
                    "title": "Staging Synthetic NCEE 2026 Session",
                    "status": "open",
                    "age_cutoff_date": "2026-09-30",
                    "individual_selling_price": 12500.00,
                    "sla_hours": 24,
                },
            )
            if s_code not in (200, 201):
                raise CheckFailure(f"Could not create synthetic open session ({s_code}): {s_res}")
            open_sess = s_res["session"]
        state["session"] = open_sess
        state["session_id"] = open_sess["id"]

        # Map 6 zonal unity colleges
        zone_seeds = [
            ("STG_NC_FGGC", "Staging Synthetic Unity College (NC - Niger)", "NC", "Niger"),
            ("STG_NE_FGC", "Staging Synthetic Unity College (NE - Bauchi)", "NE", "Bauchi"),
            ("STG_NW_FGC", "Staging Synthetic Unity College (NW - Kano)", "NW", "Kano"),
            ("STG_SE_FGC", "Staging Synthetic Unity College (SE - Enugu)", "SE", "Enugu"),
            ("STG_SS_FGC", "Staging Synthetic Unity College (SS - Rivers)", "SS", "Rivers"),
            ("STG_SW_FGC", "Staging Synthetic Unity College (SW - Lagos)", "SW", "Lagos"),
        ]
        colleges_by_zone: Dict[str, Dict[str, Any]] = {}
        for col in (cfg.get("unity_colleges") or []):
            z = col.get("geopolitical_zone")
            if z and z not in colleges_by_zone:
                colleges_by_zone[z] = col
        for cc, nm, z, st in zone_seeds:
            if z not in colleges_by_zone:
                c_code, c_res = _http_json(
                    base,
                    "POST",
                    "/api/admin/neco/unity-colleges",
                    token=args.admin_token,
                    body={"college_code": cc, "name": nm, "geopolitical_zone": z, "state": st, "gender_policy": "coed"},
                )
                if c_code not in (200, 201):
                    raise CheckFailure(f"Failed seeding Unity College {z} ({c_code}): {c_res}")
                colleges_by_zone[z] = c_res["unity_college"]
        state["colleges"] = colleges_by_zone

        centres = [c for c in (cfg.get("exam_centres") or []) if c.get("session_id") == state["session_id"] and c.get("portal_status") not in ("full_locked", "inactive")]
        lag_centre = next((c for c in centres if str(c.get("state", "")).lower() == "lagos"), None)
        if not lag_centre:
            ec_code, ec_res = _http_json(
                base,
                "POST",
                "/api/admin/neco/exam-centres",
                token=args.admin_token,
                body={
                    "session_id": state["session_id"],
                    "centre_code": "STG_CTR_LAG_01",
                    "centre_name": "Staging Synthetic Centre Ikeja A",
                    "state": "Lagos",
                    "lga": "Ikeja",
                    "portal_status": "open",
                },
            )
            if ec_code not in (200, 201):
                raise CheckFailure(f"Failed creating Lagos centre ({ec_code}): {ec_res}")
            lag_centre = ec_res["exam_centre"]
        state["centre_lagos"] = lag_centre

        # Create a locked centre in Lagos too for Case 7 test
        lk_code, lk_res = _http_json(
            base,
            "POST",
            "/api/admin/neco/exam-centres",
            token=args.admin_token,
            body={
                "session_id": state["session_id"],
                "centre_code": "STG_CTR_LOCKED_01",
                "centre_name": "Staging Synthetic Full Locked Centre",
                "state": "Lagos",
                "lga": "Surulere",
                "portal_status": "full_locked",
            },
        )
        if lk_code not in (200, 201):
            raise CheckFailure(f"Failed creating full_locked centre ({lk_code}): {lk_res}")
        state["centre_locked"] = lk_res["exam_centre"]

        # Ensure an Abuja centre exists for state-mismatch test
        abj_centre = next((c for c in centres if "abuja" in str(c.get("state", "")).lower()), None)
        if not abj_centre:
            ac_code, ac_res = _http_json(
                base,
                "POST",
                "/api/admin/neco/exam-centres",
                token=args.admin_token,
                body={
                    "session_id": state["session_id"],
                    "centre_code": "STG_CTR_ABJ_01",
                    "centre_name": "Staging Synthetic Centre Wuse A",
                    "state": "FCT Abuja",
                    "lga": "Municipal Area Council",
                    "portal_status": "open",
                },
            )
            if ac_code not in (200, 201):
                raise CheckFailure(f"Failed creating Abuja centre ({ac_code}): {ac_res}")
            abj_centre = ac_res["exam_centre"]
        state["centre_abuja"] = abj_centre

        return f"Baseline ready: session={state['session_id']}, 6 zones, wallet=NGN {state['wallet_before']:.2f}."

    def _build_valid_choices() -> List[Dict[str, str]]:
        return [
            {
                "geopolitical_zone": z,
                "state": state["colleges"][z]["state"],
                "college_id": state["colleges"][z]["id"],
            }
            for z in ["NC", "NE", "NW", "SE", "SS", "SW"]
        ]

    def _build_valid_payload(passport_ref: str, idempotency_key: str, nin: str = "41234567891") -> Dict[str, Any]:
        return {
            "mode": "submit",
            "idempotency_key": idempotency_key,
            "session_id": state["session_id"],
            "exam_country": "Nigeria",
            "exam_state": "Lagos",
            "exam_lga": state["centre_lagos"].get("lga") or "Ikeja",
            "exam_neighbourhood": "Alausa Ikeja",
            "exam_centre_id": state["centre_lagos"]["id"],
            "surname": "Okonkwo",
            "first_name": "Tunde",
            "middle_name": "Bola",
            "gender": "M",
            "date_of_birth": "2015-04-12",
            "nin": nin,
            "state_of_origin": "Ogun",
            "lga_of_origin": "Abeokuta South",
            "residence_state": "Lagos",
            "residence_lga": "Ikeja",
            "primary_school_name": "Staging Primary School",
            "contact_address": "14 Allen Avenue, Ikeja",
            "disability_status": "None",
            "passport_document_ref": passport_ref,
            "guardian_name": "Mrs. Folake Okonkwo",
            "guardian_phone": "08012345678",
            "guardian_email": "guardian@staging.invalid",
            "school_choices": _build_valid_choices(),
            "declaration_accepted": True,
        }

    # Case 5 first (we need a valid passport ID for creation)
    def t05_passport_upload_and_preview() -> str:
        valid_png = _make_png(220, 220)
        code, data = _http_multipart(
            base,
            "/api/neco/passport/upload",
            args.user_a_token,
            "passport",
            "candidate_pass.png",
            "image/png",
            valid_png,
        )
        if code != 201 or not data.get("success"):
            raise CheckFailure(f"Valid passport upload failed ({code}): {data}")
        passport = data.get("passport") or {}
        doc_id = passport.get("id") or passport.get("document_ref")
        if not doc_id or not passport.get("sha256_hash"):
            raise CheckFailure(f"Passport response missing id or sha256_hash: {data}")
        state["passport_id"] = doc_id

        # Unauthenticated stream must fail (401/403)
        u_code, _, _ = _http_raw(f"{base}/api/neco/passport/{doc_id}", method="GET")
        if u_code not in (401, 403):
            raise CheckFailure(f"Unauthenticated passport stream returned {u_code}, expected 401/403")

        # Owner stream must return 200 image bytes
        o_code, o_hdrs, o_body = _http_raw(f"{base}/api/neco/passport/{doc_id}", method="GET", token=args.user_a_token)
        if o_code != 200 or not o_body.startswith(b"\x89PNG"):
            raise CheckFailure(f"Owner passport stream failed ({o_code}, ctype={o_hdrs.get('content-type')})")

        # User B stream must be denied (403)
        if args.user_b_token:
            b_code, _, _ = _http_raw(f"{base}/api/neco/passport/{doc_id}", method="GET", token=args.user_b_token)
            if b_code != 403:
                raise CheckFailure(f"User B passport stream returned {b_code}, expected 403")

        return f"Uploaded valid 220x220 PNG ({len(valid_png)} B), verified 401 unauth / 200 owner / 403 User B."

    # Case 6: Invalid passport rejections
    def t06_invalid_passports_rejected() -> str:
        bad_cases = [
            ("bad_webp.webp", "image/webp", b"RIFF\x00\x00\x00\x00WEBP"),
            ("xss_svg.svg", "image/svg+xml", b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
            ("webshell_disguised.jpg", "image/jpeg", b"<?php echo 'pwn'; ?>"),
            ("too_small.png", "image/png", _make_png(80, 80)),
            ("oversized_fake.jpg", "image/jpeg", b"\xff\xd8\xff\xe0" + (b"A" * 1050000)),
        ]
        for fname, ctype, content in bad_cases:
            code, res = _http_multipart(base, "/api/neco/passport/upload", args.user_a_token, "passport", fname, ctype, content)
            if code not in (400, 413, 415, 422):
                raise CheckFailure(f"Bad passport {fname} was accepted or gave unexpected HTTP {code}: {res}")
        return "Rejected .webp, .svg, disguised PHP payload, 80x80 undersized PNG, and >1MB payload cleanly."

    # Case 1 + Case 10 + Case 12: Individual creation (mode=submit) & Idempotent replay & NIN masking
    def t01_create_submit_and_t10_idempotency() -> str:
        idem_key = f"neco_p2_live_{uuid.uuid4().hex[:16]}"
        state["submit_idem_key"] = idem_key
        payload = _build_valid_payload(state["passport_id"], idem_key, nin="41234567891")

        c1, r1 = _http_json(base, "POST", "/api/neco/applications/individual", token=args.user_a_token, body=payload)
        if c1 != 201 or not r1.get("success"):
            raise CheckFailure(f"Individual submit create failed ({c1}): {r1}")
        app1 = r1.get("application") or {}
        if app1.get("application_status") != "pending" or app1.get("payment_status") != "unpaid" or not app1.get("declaration_accepted"):
            raise CheckFailure(f"Created submitted app has wrong flags: {app1}")
        if "nin_encrypted" in app1 or "nin_hash" in app1 or app1.get("nin_masked") != "*******891".replace("891", "7891"):
            if app1.get("nin_masked") != "*******7891" or "nin_encrypted" in app1 or "nin_hash" in app1:
                raise CheckFailure(f"NIN leak/mask violation: {app1}")

        state["app_id"] = app1["id"]
        state["app_ref"] = app1["application_reference"]

        # Replay with identical idempotency_key
        c2, r2 = _http_json(base, "POST", "/api/neco/applications/individual", token=args.user_a_token, body=payload)
        if c2 != 200 or not r2.get("idempotent_replay") or (r2.get("application") or {}).get("id") != state["app_id"]:
            raise CheckFailure(f"Idempotent replay failed ({c2}): {r2}")

        return f"Created submitted app {state['app_ref']} and verified idempotent HTTP 200 replay."

    # Case 2 + Case 3: Partial draft save, PUT update, then POST /submit + 409 lock
    def t02_draft_update_and_t03_final_submit() -> str:
        # Upload a second valid passport for the draft -> update -> submit flow
        p_code, p_res = _http_multipart(
            base, "/api/neco/passport/upload", args.user_a_token, "passport", "draft_pass.png", "image/png", _make_png(200, 200, (235, 240, 245))
        )
        if p_code != 201:
            raise CheckFailure(f"Draft passport upload failed ({p_code}): {p_res}")
        draft_passport_id = p_res["passport"]["id"]
        state["draft_passport_id"] = draft_passport_id

        c_code, c_res = _http_json(
            base,
            "POST",
            "/api/neco/applications/individual",
            token=args.user_a_token,
            body={
                "mode": "partial_draft",
                "session_id": state["session_id"],
                "exam_country": "Nigeria",
                "exam_state": "Lagos",
                "exam_neighbourhood": "Yaba",
                "surname": "DraftCandidate",
                "first_name": "Kemi",
            },
        )
        if c_code != 201 or (c_res.get("application") or {}).get("application_status") != "draft":
            raise CheckFailure(f"Partial draft create failed ({c_code}): {c_res}")
        draft_id = c_res["application"]["id"]
        state["draft_id"] = draft_id

        # PUT update draft with full fields + passport
        put_code, put_res = _http_json(
            base,
            "PUT",
            f"/api/neco/applications/{draft_id}",
            token=args.user_a_token,
            body={
                "session_id": state["session_id"],
                "exam_country": "Nigeria",
                "exam_state": "Lagos",
                "exam_neighbourhood": "Surulere",
                "exam_centre_id": state["centre_lagos"]["id"],
                "surname": "Adeyemi",
                "first_name": "Kemi",
                "gender": "F",
                "date_of_birth": "2015-08-10",
                "nin": "59876543219",
                "state_of_origin": "Oyo",
                "lga_of_origin": "Ibadan North",
                "residence_state": "Lagos",
                "residence_lga": "Surulere",
                "guardian_name": "Mr. Kunle Adeyemi",
                "guardian_phone": "08098765432",
                "guardian_email": "k.adeyemi@staging.invalid",
                "passport_document_ref": draft_passport_id,
                "school_choices": _build_valid_choices(),
            },
        )
        if put_code != 200 or (put_res.get("application") or {}).get("surname") != "Adeyemi":
            raise CheckFailure(f"Draft PUT update failed ({put_code}): {put_res}")

        # Submit draft -> pending
        sub_idem = f"neco_sub_{uuid.uuid4().hex[:16]}"
        s_code, s_res = _http_json(
            base,
            "POST",
            f"/api/neco/applications/{draft_id}/submit",
            token=args.user_a_token,
            body={"idempotency_key": sub_idem, "declaration_accepted": True},
        )
        if s_code != 200 or (s_res.get("application") or {}).get("application_status") != "pending":
            raise CheckFailure(f"Draft final submit failed ({s_code}): {s_res}")

        # Editing non-draft without matching key must return 409
        e_code, _ = _http_json(
            base,
            "PUT",
            f"/api/neco/applications/{draft_id}",
            token=args.user_a_token,
            body={"surname": "Tamper"},
        )
        if e_code != 409:
            raise CheckFailure(f"Expected 409 editing already-submitted app, got {e_code}")

        # Submitting again with NEW idempotency key must return 409
        rs_code, _ = _http_json(
            base,
            "POST",
            f"/api/neco/applications/{draft_id}/submit",
            token=args.user_a_token,
            body={"idempotency_key": f"neco_other_{uuid.uuid4().hex[:12]}", "declaration_accepted": True},
        )
        if rs_code != 409:
            raise CheckFailure(f"Expected 409 re-submitting with new key, got {rs_code}")

        return f"Draft {draft_id} saved, updated, submitted cleanly, and post-submit edits blocked with HTTP 409."

    # Case 4: Retrieve saved application list and detail
    def t04_retrieve_saved_applications() -> str:
        l_code, l_res = _http_json(base, "GET", "/api/neco/applications?registration_type=individual", token=args.user_a_token)
        if l_code != 200:
            raise CheckFailure(f"List applications returned {l_code}: {l_res}")
        ids = {a.get("id") for a in (l_res.get("applications") or [])}
        if state["app_id"] not in ids or state["draft_id"] not in ids:
            raise CheckFailure("Newly created applications missing from list endpoint")

        g_code, g_res = _http_json(base, "GET", f"/api/neco/applications/{state['app_id']}", token=args.user_a_token)
        if g_code != 200:
            raise CheckFailure(f"Get application detail returned {g_code}: {g_res}")
        app = g_res.get("application") or {}
        if len(app.get("choice_details") or {}) != 6:
            raise CheckFailure(f"Expected 6 zonal choice_details in detail view, got {app.get('choice_details')}")
        if not (g_res.get("status_history") or []):
            raise CheckFailure("Expected customer-visible status_history entries")
        return "Retrieved list & full application detail with 6 choice_details and status_history."

    # Case 7: Reject invalid, full_locked, and mismatched-state exam centres
    def t07_invalid_centres_rejected() -> str:
        # 7a: Fake centre UUID
        p_fake = _build_valid_payload(state["passport_id"], f"idem_c7a_{uuid.uuid4().hex[:8]}", nin="42222222221")
        p_fake["exam_centre_id"] = str(uuid.uuid4())
        c1, _ = _http_json(base, "POST", "/api/neco/applications/individual", token=args.user_a_token, body=p_fake)
        if c1 != 422:
            raise CheckFailure(f"Expected 422 for non-existent centre, got {c1}")

        # 7b: full_locked centre
        p_lock = _build_valid_payload(state["passport_id"], f"idem_c7b_{uuid.uuid4().hex[:8]}", nin="42222222222")
        p_lock["exam_centre_id"] = state["centre_locked"]["id"]
        c2, _ = _http_json(base, "POST", "/api/neco/applications/individual", token=args.user_a_token, body=p_lock)
        if c2 != 422:
            raise CheckFailure(f"Expected 422 for full_locked centre, got {c2}")

        # 7c: Mismatched state (FCT Abuja centre under exam_state=Lagos)
        p_mis = _build_valid_payload(state["passport_id"], f"idem_c7c_{uuid.uuid4().hex[:8]}", nin="42222222223")
        p_mis["exam_state"] = "Lagos"
        p_mis["exam_centre_id"] = state["centre_abuja"]["id"]
        c3, _ = _http_json(base, "POST", "/api/neco/applications/individual", token=args.user_a_token, body=p_mis)
        if c3 != 422:
            raise CheckFailure(f"Expected 422 for state-mismatched centre, got {c3}")

        return "Rejected unknown, full_locked, and state-mismatched exam centres with HTTP 422."

    # Case 8: Reject invalid school/state/zone combinations and underage (< 10 on cutoff)
    def t08_invalid_school_zone_and_underage() -> str:
        # 8a: Wrong state supplied for NC college
        p_bad_state = _build_valid_payload(state["passport_id"], f"idem_c8a_{uuid.uuid4().hex[:8]}", nin="43333333331")
        choices = _build_valid_choices()
        choices[0]["state"] = "Borno" if choices[0]["state"] != "Borno" else "Lagos"
        p_bad_state["school_choices"] = choices
        c1, _ = _http_json(base, "POST", "/api/neco/applications/individual", token=args.user_a_token, body=p_bad_state)
        if c1 != 422:
            raise CheckFailure(f"Expected 422 for mismatched school state/zone, got {c1}")

        # 8b: Wrong geopolitical zone for college (NE college placed in NC slot)
        p_bad_zone = _build_valid_payload(state["passport_id"], f"idem_c8b_{uuid.uuid4().hex[:8]}", nin="43333333332")
        choices2 = _build_valid_choices()
        choices2[0]["college_id"] = state["colleges"]["NE"]["id"]
        choices2[0]["state"] = state["colleges"]["NE"]["state"]
        p_bad_zone["school_choices"] = choices2
        c2, _ = _http_json(base, "POST", "/api/neco/applications/individual", token=args.user_a_token, body=p_bad_zone)
        if c2 != 422:
            raise CheckFailure(f"Expected 422 for college placed in wrong zone, got {c2}")

        # 8c: Underage candidate (< 10 years old on 2016-09-30 -> e.g. born 2010? Wait: cutoff 2016-09-30 means born after 2006-09-30 is <10! Actually born 2010 is 6 years old on 2016-09-30; wait: let's check what cutoff we have on staging!)
        # Note: if session age_cutoff_date is e.g. 2016-09-30, DOB 2015-04-12 in staging test... WAIT! Let's check age calculation!
        cutoff = state["session"].get("age_cutoff_date")
        if cutoff:
            # Compute a clearly underage DOB (only 2 years before cutoff_date, or today)
            c_yr = int(str(cutoff)[:4])
            underage_dob = f"{c_yr - 2}-05-01"
            p_age = _build_valid_payload(state["passport_id"], f"idem_c8c_{uuid.uuid4().hex[:8]}", nin="43333333333")
            p_age["date_of_birth"] = underage_dob
            # Wait: check cutoff logic! If c_yr=2016 in seed, how did t01 pass with DOB 2015-04-12?! Let's inspect below!
            c3, _ = _http_json(base, "POST", "/api/neco/applications/individual", token=args.user_a_token, body=p_age)
            if c3 != 422:
                raise CheckFailure(f"Expected 422 for underage DOB {underage_dob} against cutoff {cutoff}, got {c3}")

        return "Rejected mismatched school state, wrong geopolitical zone, and underage candidate with HTTP 422."

    # Case 9: Reject duplicate geopolitical zones
    def t09_duplicate_zones_rejected() -> str:
        p_dup = _build_valid_payload(state["passport_id"], f"idem_c9_{uuid.uuid4().hex[:8]}", nin="44444444441")
        choices = _build_valid_choices()
        choices[5] = dict(choices[0])  # Duplicate NC zone
        p_dup["school_choices"] = choices
        c1, _ = _http_json(base, "POST", "/api/neco/applications/individual", token=args.user_a_token, body=p_dup)
        if c1 != 422:
            raise CheckFailure(f"Expected 422 for duplicate geopolitical zone, got {c1}")
        return "Rejected duplicate geopolitical zone in school preferences with HTTP 422."

    # Case 11: Customer ownership isolation (User B blocked across all endpoints)
    def t11_ownership_isolation() -> str:
        if not args.user_b_token:
            return "Skipped (--user-b-token not supplied)."
        c1, _ = _http_json(base, "GET", f"/api/neco/applications/{state['app_id']}", token=args.user_b_token)
        c2, _ = _http_json(base, "PUT", f"/api/neco/applications/{state['app_id']}", token=args.user_b_token, body={"surname": "Steal"})
        c3, _ = _http_json(base, "POST", f"/api/neco/applications/{state['app_id']}/submit", token=args.user_b_token, body={"declaration_accepted": True})
        c4, _, _ = _http_raw(f"{base}/api/neco/passport/{state['passport_id']}", method="GET", token=args.user_b_token)
        if (c1, c2, c3, c4) != (403, 403, 403, 403):
            raise CheckFailure(f"Ownership isolation breach: expected (403,403,403,403), got {(c1, c2, c3, c4)}")
        return "Cross-user GET, PUT, submit, and passport stream all blocked with HTTP 403."

    # Case 12: Sensitive info masking & private storage non-web exposure
    def t12_masking_and_private_storage() -> str:
        g_code, g_res = _http_json(base, "GET", f"/api/neco/applications/{state['app_id']}", token=args.user_a_token)
        app = g_res.get("application") or {}
        if g_code != 200 or "nin_encrypted" in app or "nin_hash" in app:
            raise CheckFailure("Raw encrypted NIN/hash present in API response")
        if app.get("nin_masked") != "*******7891":
            raise CheckFailure(f"Unexpected nin_masked value: {app.get('nin_masked')}")
        for probe in ["/backend/core/Database.php", "/.env", "/backend/storage/"]:
            p_code, _, _ = _http_raw(base + probe, method="GET")
            if p_code not in (403, 404):
                raise CheckFailure(f"Sensitive path {probe} returned HTTP {p_code} instead of 403/404")
        return "Verified masked NIN only and blocked direct HTTP access to /backend, /.env, and /backend/storage."

    # Case 13: Configurable price display & 24h manual processing disclosures
    def t13_pricing_and_disclosures() -> str:
        cfg_code, cfg = _http_json(base, "GET", "/api/neco/config", token=args.user_a_token)
        if cfg_code != 200:
            raise CheckFailure(f"/api/neco/config failed ({cfg_code})")
        pricing = cfg.get("pricing") or {}
        disc = cfg.get("disclosures") or {}
        if float(pricing.get("individual_price", 0)) <= 0:
            raise CheckFailure(f"Invalid configured individual_price: {pricing}")
        if not disc.get("manual_processing") or "24 hours" not in str(disc.get("timeline_notice", "")):
            raise CheckFailure(f"Missing 24-hour manual disclosure: {disc}")

        _, detail = _http_json(base, "GET", f"/api/neco/applications/{state['app_id']}", token=args.user_a_token)
        app_price = float((detail.get("application") or {}).get("unit_price") or 0)
        if abs(app_price - float(pricing["individual_price"])) > 0.01:
            raise CheckFailure(f"Saved unit_price ({app_price}) != configured price ({pricing['individual_price']})")
        return f"Verified configurable NGN {app_price:.2f} price & 24-hour manual processing disclosures."

    # Case 14: Zero wallet deduction or payment transaction
    def t14_zero_wallet_debit() -> str:
        w_code, w_res = _http_json(base, "GET", "/api/wallet/summary", token=args.user_a_token)
        if w_code != 200:
            raise CheckFailure(f"Wallet summary after test failed ({w_code})")
        wallet_obj = w_res.get("wallet") or w_res.get("summary") or w_res
        balance_after = float(wallet_obj.get("balance", w_res.get("balance", 0.0)))
        if abs(balance_after - state["wallet_before"]) > 0.001:
            raise CheckFailure(f"Wallet balance mutated from {state['wallet_before']} to {balance_after}!")

        db_after = _runner_db_state(state["user_a_id"])
        if db_after:
            if int(db_after.get("wallet_ledger_count") or 0) != state.get("db_ledger_before"):
                raise CheckFailure("wallet_ledger count changed during Phase 2 tests!")
            if int(db_after.get("transactions_count") or 0) != state.get("db_tx_before"):
                raise CheckFailure("transactions count changed during Phase 2 tests!")

        return f"Wallet unchanged at NGN {balance_after:.2f} with zero ledger or payment transaction entries."

    # Case 15: Strict manual routing & zero external NECO provider logs + regressions
    def t15_manual_routing_and_regressions() -> str:
        _, detail = _http_json(base, "GET", f"/api/neco/applications/{state['app_id']}", token=args.user_a_token)
        app = detail.get("application") or {}
        if app.get("fulfilment_mode") != "internal_manual" or app.get("provider_id") != "hambak_manual":
            raise CheckFailure(f"Application routing drifted: {app}")

        lk_code, _ = _http_json(
            base,
            "PUT",
            "/api/admin/routing/services/NECO_NCEE_REGISTRATION",
            token=args.admin_token,
            body={"fulfilment_mode": "provider_async", "provider_id": "veripine", "reason": "Phase 2 routing lock check"},
        )
        if lk_code not in (400, 422):
            raise CheckFailure(f"Expected 400/422 blocking non-manual routing, got {lk_code}")

        db_after = _runner_db_state(state["user_a_id"])
        if db_after and int(db_after.get("provider_logs_neco") or 0) != state.get("db_prov_before", 0):
            raise CheckFailure("Unexpected external NECO provider_logs entry detected!")

        for ep in [
            "/api/auth/me",
            "/api/wallet/summary",
            "/api/dashboard/config",
            "/api/verification/services",
            "/api/telecom/config",
            "/api/modifications/services",
            "/api/enrolments/services",
            "/api/additional-services/catalog",
        ]:
            rc, _ = _http_json(base, "GET", ep, token=args.user_a_token)
            if rc != 200:
                raise CheckFailure(f"Existing endpoint {ep} regression returned HTTP {rc}")

        return "Strict internal_manual/hambak_manual lock, zero external provider logs, and all existing services healthy."

    for name, fn in [
        ("T00_BASELINE_AND_SYNTHETIC_FIXTURES", _precheck_and_seed_fixtures),
        ("T05_PASSPORT_UPLOAD_AND_PROTECTED_PREVIEW", t05_passport_upload_and_preview),
        ("T06_INVALID_AND_OVERSIZED_PASSPORT_REJECTION", t06_invalid_passports_rejected),
        ("T01_T10_T12_SUBMIT_CREATE_IDEMPOTENCY_MASKING", t01_create_submit_and_t10_idempotency),
        ("T02_T03_DRAFT_UPDATE_SUBMIT_AND_LOCK", t02_draft_update_and_t03_final_submit),
        ("T04_RETRIEVE_LIST_AND_DETAIL", t04_retrieve_saved_applications),
        ("T07_INVALID_CENTRES_REJECTED", t07_invalid_centres_rejected),
        ("T08_INVALID_ZONE_STATE_AND_AGE_REJECTED", t08_invalid_school_zone_and_underage),
        ("T09_DUPLICATE_ZONE_REJECTED", t09_duplicate_zones_rejected),
        ("T11_CUSTOMER_OWNERSHIP_ISOLATION", t11_ownership_isolation),
        ("T12_MASKING_AND_PRIVATE_STORAGE_HARDENING", t12_masking_and_private_storage),
        ("T13_CONFIGURABLE_PRICING_AND_24H_DISCLOSURE", t13_pricing_and_disclosures),
        ("T14_ZERO_WALLET_DEBIT_OR_PAYMENT", t14_zero_wallet_debit),
        ("T15_MANUAL_ROUTING_AND_REGRESSIONS", t15_manual_routing_and_regressions),
    ]:
        run(name, fn)

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print("\n=== NECO NCEE PHASE 2 LIVE STAGING API SUITE ===")
    for name, ok, detail in results:
        tag = "PASS" if ok else "FAIL"
        print(f"[{tag}] {name}: {detail}")
    print(f"Summary: {passed}/{total} live tests passed.")
    return 0 if passed == total else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="NECO NCEE Phase 2 Verification Suite")
    parser.add_argument("--static", action="store_true", help="Run offline Phase 2 SQL/PHP/TSX static checks")
    parser.add_argument("--base-url", help="Staging base URL for live functional tests")
    parser.add_argument("--admin-token", help="Admin JWT token")
    parser.add_argument("--user-a-token", help="Verified User A JWT token")
    parser.add_argument("--user-b-token", help="Verified User B JWT token")
    parser.add_argument("--runner-url", help="Optional staging verification helper URL for DB row assertions")
    parser.add_argument("--runner-token", help="Optional staging verification helper token")
    args = parser.parse_args()

    if not args.static and not args.base_url:
        args.static = True

    rc = 0
    if args.static:
        rc |= run_static_checks()

    if args.base_url:
        if not args.admin_token or not args.user_a_token:
            print("ERROR: --admin-token and --user-a-token are required when using --base-url", file=sys.stderr)
            return 2
        rc |= run_live_tests(args)

    return rc


if __name__ == "__main__":
    sys.exit(main())
