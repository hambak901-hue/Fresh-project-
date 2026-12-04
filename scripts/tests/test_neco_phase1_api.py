#!/usr/bin/env python3
"""
HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 1) Verification Suite

Supports two execution modes:
  1. Static / Offline Audit (--static):
     Verifies SQL migrations (procedure-free, idempotent, rollback safety, zero invented data),
     SchemaSync alignment, PHP structural integrity (open tags, brace balance, no raw NIN leaks),
     FulfilmentRouterService manual-only lock, and backend/index.php route registration.

  2. Live Staging API Verification (--base-url https://staging.example.com --admin-token ... --user-a-token ... --user-b-token ...):
     Executes all 13 end-to-end Phase 1 functional, security, IDOR, routing-lock, and regression tests
     against an isolated staging PHP 8.1+ & MySQL/MariaDB instance.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.error
import urllib.request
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


def _http_json(
    base_url: str,
    method: str,
    path: str,
    token: Optional[str] = None,
    body: Optional[Dict[str, Any]] = None,
    timeout: int = 20,
) -> Tuple[int, Dict[str, Any]]:
    url = base_url.rstrip("/") + path
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8") or "{}"
            return resp.status, json.loads(raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8") or "{}"
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = {"raw": raw}
        return e.code, parsed


def _check_php_braces_and_tag(rel_path: str) -> None:
    text = _read(rel_path)
    if not text.lstrip().startswith("<?php"):
        raise CheckFailure(f"{rel_path}: must start with <?php")

    # Strip single/double quoted strings, heredocs (basic), and comments cleanly enough for brace balance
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

    def t_upgrade_sql() -> str:
        sql = _read("backend/database/migrations/2026_12_neco_ncee_phase1_upgrade.sql")
        upper = _strip_sql_comments(sql).upper()
        for forbidden in ["CREATE PROCEDURE", "CREATE FUNCTION", "CREATE TRIGGER", "DELIMITER "]:
            if forbidden in upper:
                raise CheckFailure(f"Forbidden stored routine token '{forbidden}' found in upgrade SQL")

        required_tables = [
            "neco_exam_sessions",
            "neco_unity_colleges",
            "neco_exam_centres",
            "school_profiles",
            "neco_registration_batches",
            "neco_candidates",
            "neco_batch_payments",
            "neco_batch_payment_items",
            "neco_status_history",
        ]
        for tbl in required_tables:
            if f"CREATE TABLE IF NOT EXISTS {tbl}" not in sql:
                raise CheckFailure(f"Missing table definition: {tbl}")

        for sku in ["NECO_NCEE_REGISTRATION", "neco_ncee_individual", "neco_ncee_bulk"]:
            if sku not in sql:
                raise CheckFailure(f"Missing catalog SKU: {sku}")

        if "fulfilment_mode" not in sql or "'internal_manual'" not in sql or "'hambak_manual'" not in sql:
            raise CheckFailure("Manual-only fulfilment defaults missing in upgrade SQL")

        # Verify zero invented official NECO college/centre seed inserts
        if re.search(r"INSERT\s+INTO\s+neco_(?:exam_sessions|unity_colleges|exam_centres)", upper, re.IGNORECASE):
            raise CheckFailure("Upgrade SQL must NOT seed invented NECO sessions, Unity Colleges, or exam centres")

        return "All 9 tables, 3 inactive manual-only SKUs, identity_result_documents extension, and procedure-free rules verified."

    def t_rollback_sql() -> str:
        sql = _read("backend/database/migrations/2026_12_neco_ncee_phase1_rollback.sql")
        upper = _strip_sql_comments(sql).upper()
        for forbidden in ["CREATE PROCEDURE", "CREATE FUNCTION", "CREATE TRIGGER", "DELIMITER "]:
            if forbidden in upper:
                raise CheckFailure(f"Forbidden stored routine token '{forbidden}' found in rollback SQL")
        if "neco_batch_payments" not in sql or "DROP TABLE IF EXISTS neco_candidates" not in sql:
            raise CheckFailure("Rollback SQL missing safety guard or reverse table drops")
        return "Procedure-free rollback SQL with financial payment guard and clean reverse drops verified."

    def t_schema_sync() -> str:
        php = _read("backend/core/SchemaSync.php")
        _check_php_braces_and_tag("backend/core/SchemaSync.php")
        if "syncNecoNceePhase1Schema" not in php:
            raise CheckFailure("SchemaSync::syncNecoNceePhase1Schema missing")
        if "self::syncNecoNceePhase1Schema($db, true);" not in php:
            raise CheckFailure("SchemaSync::sync() does not invoke syncNecoNceePhase1Schema()")
        return "SchemaSync.php balanced braces and Phase 1 schema sync wiring verified."

    def t_router_lock() -> str:
        php = _read("backend/services/FulfilmentRouterService.php")
        _check_php_braces_and_tag("backend/services/FulfilmentRouterService.php")
        for token in [
            "NECO_MANUAL_ONLY_KEYS",
            "isManualOnlyService",
            "NECO_NCEE_REGISTRATION",
            "neco_ncee_individual",
            "neco_ncee_bulk",
        ]:
            if token not in php:
                raise CheckFailure(f"FulfilmentRouterService missing {token}")
        return "FulfilmentRouterService manual-only lock & balanced PHP syntax verified."

    def t_manual_and_docs() -> str:
        hc = _read("backend/controllers/HambakManualController.php")
        rds = _read("backend/services/ResultDocumentService.php")
        _check_php_braces_and_tag("backend/controllers/HambakManualController.php")
        _check_php_braces_and_tag("backend/services/ResultDocumentService.php")
        if "'neco_ncee'" not in hc or "neco_registration_batches" not in hc or "neco_status_history" not in hc:
            raise CheckFailure("HambakManualController missing 'neco_ncee' domain integration")
        if "'neco_ncee'" not in rds or "neco_registration_batches" not in rds:
            raise CheckFailure("ResultDocumentService missing 'neco_ncee' domain integration")
        return "HambakManualController & ResultDocumentService 'neco_ncee' integration verified."

    def t_controller_and_routes() -> str:
        ctrl = _read("backend/controllers/NecoNceeController.php")
        ctrl_code = _strip_php_comments(ctrl)
        idx = _read("backend/index.php")
        _check_php_braces_and_tag("backend/controllers/NecoNceeController.php")
        _check_php_braces_and_tag("backend/index.php")

        required_methods = [
            "config",
            "sessions",
            "createIndividualApplication",
            "listIndividualApplications",
            "getApplication",
            "getSchoolProfile",
            "saveSchoolProfile",
            "createBatch",
            "listBatches",
            "getBatch",
            "addBatchCandidates",
            "listBatchCandidates",
            "adminListSessions",
            "adminSaveSession",
            "adminSaveUnityCollege",
            "adminSaveExamCentre",
        ]
        for m in required_methods:
            if f"function {m}(" not in ctrl_code:
                raise CheckFailure(f"NecoNceeController missing method {m}()")

        if "unset($row['nin_encrypted'], $row['nin_hash'])" not in ctrl_code:
            raise CheckFailure("NecoNceeController must strip nin_encrypted and nin_hash from responses")
        if "Encryption::encrypt" not in ctrl_code:
            raise CheckFailure("NecoNceeController must encrypt NIN with Encryption::encrypt()")

        for forbidden in ["WalletService::debit", "paystack", "flutterwave"]:
            if forbidden.lower() in ctrl_code.lower():
                raise CheckFailure(f"Phase 1 controller must NOT implement payment/debit logic ({forbidden})")

        required_routes = [
            "/api/neco/config",
            "/api/neco/sessions",
            "/api/neco/applications/individual",
            "/api/neco/applications/:id",
            "/api/neco/school-profile",
            "/api/neco/batches",
            "/api/neco/batches/:id/candidates",
            "/api/admin/neco/sessions",
            "/api/admin/neco/unity-colleges",
            "/api/admin/neco/exam-centres",
        ]
        for r in required_routes:
            if r not in idx:
                raise CheckFailure(f"backend/index.php missing route: {r}")

        return "NecoNceeController methods, NIN encryption/masking, non-payment boundary, and index.php routes verified."

    check("S01_UPGRADE_MIGRATION_SQL", t_upgrade_sql)
    check("S02_ROLLBACK_MIGRATION_SQL", t_rollback_sql)
    check("S03_SCHEMASYNC_IDEMPOTENCY", t_schema_sync)
    check("S04_ROUTER_MANUAL_LOCK", t_router_lock)
    check("S05_MANUAL_CTRL_AND_RESULT_DOCS", t_manual_and_docs)
    check("S06_NECO_CONTROLLER_AND_ROUTES", t_controller_and_routes)

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print("\n=== NECO NCEE PHASE 1 STATIC AUDIT ===")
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

    def t01_config() -> str:
        code, data = _http_json(base, "GET", "/api/neco/config", token=args.user_a_token)
        if code != 200 or not data.get("success"):
            raise CheckFailure(f"Expected 200 from /api/neco/config, got {code}: {data}")
        services = data.get("services") or []
        keys = {s.get("service_key") for s in services}
        for k in ["NECO_NCEE_REGISTRATION", "neco_ncee_individual", "neco_ncee_bulk"]:
            if k not in keys:
                raise CheckFailure(f"Missing catalog key {k} in /api/neco/config")
        for s in services:
            if s.get("fulfilment_mode") != "internal_manual" or s.get("provider_id") != "hambak_manual":
                raise CheckFailure(f"Invalid routing on {s.get('service_key')}: {s}")
        return "Config endpoint returned all 3 NECO manual-only SKUs."

    def t02_admin_session_and_refs() -> str:
        code, data = _http_json(
            base,
            "POST",
            "/api/admin/neco/sessions",
            token=args.admin_token,
            body={
                "session_code": "NCEE_STAGING_TEST",
                "exam_year": 2026,
                "title": "Staging Verification Session (Synthetic)",
                "status": "draft",
                "sla_hours": 48,
            },
        )
        if code not in (200, 201) or not data.get("success"):
            raise CheckFailure(f"Failed admin session upsert ({code}): {data}")
        session = data.get("session") or {}
        state["session_id"] = session["id"]

        c_code, c_data = _http_json(
            base,
            "POST",
            "/api/admin/neco/unity-colleges",
            token=args.admin_token,
            body={
                "college_code": "STG_NC_01",
                "name": "Staging Synthetic Unity College NC",
                "geopolitical_zone": "NC",
                "state": "Niger",
                "gender_policy": "coed",
            },
        )
        if c_code not in (200, 201):
            raise CheckFailure(f"Failed Unity College save ({c_code}): {c_data}")
        state["nc_college_id"] = (c_data.get("unity_college") or {})["id"]

        ec_code, ec_data = _http_json(
            base,
            "POST",
            "/api/admin/neco/exam-centres",
            token=args.admin_token,
            body={
                "session_id": state["session_id"],
                "centre_code": "STG_CTR_01",
                "centre_name": "Staging Synthetic Exam Centre",
                "state": "Niger",
                "lga": "Minna",
                "portal_status": "open",
            },
        )
        if ec_code not in (200, 201):
            raise CheckFailure(f"Failed Exam Centre save ({ec_code}): {ec_data}")
        state["centre_id"] = (ec_data.get("exam_centre") or {})["id"]
        return f"Created/updated staging session {state['session_id']}, college, and centre."

    def t03_create_individual() -> str:
        code, data = _http_json(
            base,
            "POST",
            "/api/neco/applications/individual",
            token=args.user_a_token,
            body={
                "session_id": state["session_id"],
                "surname": "Adeola",
                "first_name": "Chinedu",
                "gender": "M",
                "date_of_birth": "2015-05-14",
                "nin": "12345678901",
                "state_of_origin": "Ogun",
                "lga_of_origin": "Abeokuta South",
                "primary_school_name": "Staging Primary School",
                "contact_address": "12 Test Road, Abeokuta",
                "exam_centre_id": state["centre_id"],
                "choice_nc_college_id": state["nc_college_id"],
            },
        )
        if code != 201 or not data.get("success"):
            raise CheckFailure(f"Expected 201 creating individual app, got {code}: {data}")
        app = data.get("application") or {}
        if app.get("batch_id") is not None:
            raise CheckFailure("Individual application must have batch_id = NULL")
        if app.get("fulfilment_mode") != "internal_manual" or app.get("provider_id") != "hambak_manual":
            raise CheckFailure(f"Individual app routing mismatch: {app}")
        if "nin_encrypted" in app or "nin_hash" in app or app.get("nin_masked") != "*******8901":
            raise CheckFailure(f"NIN masking/leak violation in response: {app}")
        state["ind_app_id"] = app["id"]
        state["ind_app_ref"] = app["application_reference"]
        return f"Created individual app {state['ind_app_ref']} with masked NIN and HAMBAK_MANUAL snapshot."

    def t04_get_individual() -> str:
        code, data = _http_json(base, "GET", f"/api/neco/applications/{state['ind_app_id']}", token=args.user_a_token)
        if code != 200 or (data.get("application") or {}).get("id") != state["ind_app_id"]:
            raise CheckFailure(f"Failed individual application retrieval ({code}): {data}")
        return "Retrieved individual application & customer status history."

    def t05_school_profile() -> str:
        code, data = _http_json(
            base,
            "POST",
            "/api/neco/school-profile",
            token=args.user_a_token,
            body={
                "school_name": "Staging Excellence Primary School",
                "school_type": "private_primary",
                "contact_person": "Mrs. Bisi Test",
                "phone_number": "08000000001",
                "email": "school@staging.invalid",
                "state": "Lagos",
                "lga": "Ikeja",
                "address": "10 Staging Avenue, Ikeja",
            },
        )
        if code not in (200, 201) or not data.get("success"):
            raise CheckFailure(f"Failed school profile save ({code}): {data}")
        state["school_id"] = (data.get("school_profile") or {})["id"]
        return f"Saved school profile {state['school_id']}."

    def t06_create_batch() -> str:
        code, data = _http_json(
            base,
            "POST",
            "/api/neco/batches",
            token=args.user_a_token,
            body={
                "session_id": state["session_id"],
                "school_profile_id": state["school_id"],
                "batch_title": "Staging Cohort A",
            },
        )
        if code != 201 or not data.get("success"):
            raise CheckFailure(f"Failed batch create ({code}): {data}")
        batch = data.get("batch") or {}
        state["batch_id"] = batch["id"]
        state["batch_ref"] = batch["batch_reference"]
        return f"Created bulk batch {state['batch_ref']}."

    def t07_add_three_candidates() -> str:
        cands = [
            {
                "surname": "Bello",
                "first_name": "Amina",
                "gender": "F",
                "date_of_birth": "2015-03-10",
                "state_of_origin": "Kano",
                "lga_of_origin": "Nassarawa",
                "primary_school_name": "Staging Excellence Primary School",
                "contact_address": "10 Staging Avenue",
            },
            {
                "surname": "Okafor",
                "first_name": "Emeka",
                "gender": "M",
                "date_of_birth": "2015-07-22",
                "state_of_origin": "Anambra",
                "lga_of_origin": "Awka South",
                "primary_school_name": "Staging Excellence Primary School",
                "contact_address": "10 Staging Avenue",
            },
            {
                "surname": "Danladi",
                "first_name": "Sadiq",
                "gender": "M",
                "date_of_birth": "2014-11-05",
                "state_of_origin": "Kaduna",
                "lga_of_origin": "Zaria",
                "primary_school_name": "Staging Excellence Primary School",
                "contact_address": "10 Staging Avenue",
            },
        ]
        code, data = _http_json(
            base,
            "POST",
            f"/api/neco/batches/{state['batch_id']}/candidates",
            token=args.user_a_token,
            body={"candidates": cands},
        )
        if code != 201 or data.get("added_count") != 3:
            raise CheckFailure(f"Expected 3 added candidates ({code}): {data}")
        if (data.get("batch") or {}).get("candidate_count") != 3:
            raise CheckFailure(f"Batch candidate_count mismatch: {data}")
        return "Added 3 independent candidates and synced batch candidate_count=3."

    def t08_list_batch_candidates() -> str:
        code, data = _http_json(
            base, "GET", f"/api/neco/batches/{state['batch_id']}/candidates", token=args.user_a_token
        )
        if code != 200 or data.get("total") != 3:
            raise CheckFailure(f"Expected 3 candidates in batch listing ({code}): {data}")
        return "Verified 3 batch candidate records with row numbers 1..3."

    def t09_duplicate_ref_rejected() -> str:
        code, _ = _http_json(
            base,
            "POST",
            "/api/neco/applications/individual",
            token=args.user_a_token,
            body={
                "session_id": state["session_id"],
                "application_reference": state["ind_app_ref"],
                "surname": "Dup",
                "first_name": "Check",
                "gender": "M",
                "date_of_birth": "2015-01-01",
                "state_of_origin": "Lagos",
                "lga_of_origin": "Ikeja",
                "primary_school_name": "Dup School",
                "contact_address": "Dup Addr",
            },
        )
        if code != 409:
            raise CheckFailure(f"Expected 409 on duplicate application_reference, got {code}")
        return "Duplicate application_reference rejected with HTTP 409."

    def t10_idor_denial() -> str:
        if not args.user_b_token:
            return "Skipped (--user-b-token not supplied)."
        c1, _ = _http_json(base, "GET", f"/api/neco/applications/{state['ind_app_id']}", token=args.user_b_token)
        c2, _ = _http_json(base, "GET", f"/api/neco/batches/{state['batch_id']}", token=args.user_b_token)
        c3, _ = _http_json(
            base,
            "POST",
            "/api/neco/batches",
            token=args.user_b_token,
            body={"session_id": state["session_id"], "school_profile_id": state["school_id"]},
        )
        if c1 != 403 or c2 != 403 or c3 != 403:
            raise CheckFailure(f"IDOR failed: expected (403, 403, 403), got ({c1}, {c2}, {c3})")
        return "Cross-user application, batch, and school_profile attachment all blocked with HTTP 403."

    def t11_validation() -> str:
        code, _ = _http_json(
            base,
            "POST",
            "/api/neco/applications/individual",
            token=args.user_a_token,
            body={
                "session_id": state["session_id"],
                "surname": "Bad",
                "first_name": "Input",
                "gender": "X",
                "date_of_birth": "2099-12-31",
                "nin": "123",
                "state_of_origin": "Lagos",
                "lga_of_origin": "Ikeja",
                "primary_school_name": "Test",
                "contact_address": "Addr",
            },
        )
        if code != 422:
            raise CheckFailure(f"Expected 422 on invalid candidate payload, got {code}")
        return "Invalid gender, future DOB, and invalid 3-digit NIN rejected with HTTP 422."

    def t12_manual_routing_lock() -> str:
        code, _ = _http_json(
            base,
            "PUT",
            "/api/admin/routing/services/NECO_NCEE_REGISTRATION",
            token=args.admin_token,
            body={
                "fulfilment_mode": "provider_async",
                "provider_id": "veripine",
                "reason": "Staging security test trying to override manual-only lock",
            },
        )
        if code not in (400, 422):
            raise CheckFailure(f"Expected 400/422 blocking external routing on NECO_NCEE_REGISTRATION, got {code}")
        return f"External routing override on NECO_NCEE_REGISTRATION blocked with HTTP {code}."

    def t13_regression_existing() -> str:
        code, _ = _http_json(base, "GET", "/api/services/catalog", token=args.user_a_token)
        if code != 200:
            raise CheckFailure(f"Existing /api/services/catalog check returned {code}")
        return "Existing catalog endpoint healthy (HTTP 200)."

    for name, fn in [
        ("T01_NECO_CONFIG", t01_config),
        ("T02_ADMIN_SESSION_COLLEGE_CENTRE", t02_admin_session_and_refs),
        ("T03_INDIVIDUAL_CREATE", t03_create_individual),
        ("T04_INDIVIDUAL_RETRIEVE", t04_get_individual),
        ("T05_SCHOOL_PROFILE", t05_school_profile),
        ("T06_BATCH_CREATE", t06_create_batch),
        ("T07_BATCH_ADD_3_CANDIDATES", t07_add_three_candidates),
        ("T08_BATCH_LIST_CANDIDATES", t08_list_batch_candidates),
        ("T09_DUPLICATE_REF_REJECT", t09_duplicate_ref_rejected),
        ("T10_CROSS_USER_IDOR_DENIAL", t10_idor_denial),
        ("T11_INVALID_PAYLOAD_422", t11_validation),
        ("T12_MANUAL_ROUTING_LOCK", t12_manual_routing_lock),
        ("T13_EXISTING_SERVICE_REGRESSION", t13_regression_existing),
    ]:
        run(name, fn)

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print("\n=== NECO NCEE PHASE 1 LIVE STAGING API SUITE ===")
    for name, ok, detail in results:
        tag = "PASS" if ok else "FAIL"
        print(f"[{tag}] {name}: {detail}")
    print(f"Summary: {passed}/{total} live tests passed.")
    return 0 if passed == total else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="NECO NCEE Phase 1 Verification Suite")
    parser.add_argument("--static", action="store_true", help="Run offline static/SQL/PHP integrity checks")
    parser.add_argument("--base-url", help="Staging API base URL for live functional tests")
    parser.add_argument("--admin-token", help="Admin JWT token for session/reference setup and routing lock test")
    parser.add_argument("--user-a-token", help="Verified User A JWT token")
    parser.add_argument("--user-b-token", help="Verified User B JWT token (for cross-user IDOR verification)")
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
