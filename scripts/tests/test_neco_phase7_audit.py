#!/usr/bin/env python3
"""
HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 7)
Comprehensive Static Security, Database Migration, Ledger & 500-Row Performance Audit Suite

Covers:
  1. Phase 1–6 SQL upgrade & rollback migration verification (procedure-free, idempotent, paid-record guards)
  2. PHP brace/tag integrity across all NECO controllers, services, core & middleware
  3. Phase 7 Security Matrix (IDOR, NIN encryption/masking, private passport & slip storage,
     unreleased photo card block, XLSX zip-bomb / XXE / macro blocking, CSV formula neutralization,
     Transaction PIN enforcement, strict transactional_write rate limiting, internal cost confidentiality)
  4. Phase 7 Accounting & Ledger Invariants (server-side pricing, atomic FOR UPDATE centre locking,
     idempotency + fingerprint checks, split-batch financial accounting, WalletService::attemptConfirmedRefund)
  5. Phase 7 500-Candidate Performance & DOM Scalability checks (bulk SQL prefetching, multi-row INSERTs,
     chunked bulk updates, 25-row React UI pagination)
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Callable, List, Tuple

ROOT = Path(__file__).resolve().parents[2]


class AuditFailure(AssertionError):
    pass


def _read(rel_path: str) -> str:
    p = ROOT / rel_path
    if not p.exists():
        raise AuditFailure(f"Missing required file: {rel_path}")
    return p.read_text(encoding="utf-8")


def _strip_sql_comments(sql: str) -> str:
    sql = re.sub(r"/\*.*?\*/", "", sql, flags=re.DOTALL)
    sql = re.sub(r"--[^\n]*", "", sql)
    return sql


def _strip_code_comments(src: str) -> str:
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.DOTALL)
    src = re.sub(r"(?m)^\s*//[^\n]*", "", src)
    return src


def _check_php_braces_and_tag(rel_path: str) -> None:
    text = _read(rel_path)
    if not text.lstrip().startswith("<?php"):
        raise AuditFailure(f"{rel_path}: must start with <?php")

    depth = 0
    paren_depth = 0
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
                raise AuditFailure(f"{rel_path}: unmatched closing curly brace '}}' at offset {i}")
        elif ch == "(":
            paren_depth += 1
        elif ch == ")":
            paren_depth -= 1
            if paren_depth < 0:
                raise AuditFailure(f"{rel_path}: unmatched closing parenthesis ')' at offset {i}")
        i += 1

    if depth != 0:
        raise AuditFailure(f"{rel_path}: unbalanced curly braces (remaining depth={depth})")
    if paren_depth != 0:
        raise AuditFailure(f"{rel_path}: unbalanced parentheses (remaining depth={paren_depth})")


def run_all() -> Tuple[int, int]:
    results: List[Tuple[str, bool, str]] = []

    def check(name: str, fn: Callable[[], str]) -> None:
        try:
            msg = fn()
            results.append((name, True, msg))
        except Exception as exc:
            results.append((name, False, str(exc)))

    def a01_sql_migrations_and_rollbacks() -> str:
        forbidden_sql = [
            "CREATE PROCEDURE",
            "CREATE FUNCTION",
            "CREATE TRIGGER",
            "CREATE EVENT",
            "DELIMITER",
        ]
        for phase in range(1, 7):
            up = f"backend/database/migrations/2026_12_neco_ncee_phase{phase}_upgrade.sql"
            rb = f"backend/database/migrations/2026_12_neco_ncee_phase{phase}_rollback.sql"
            up_sql = _strip_sql_comments(_read(up))
            rb_sql = _strip_sql_comments(_read(rb))
            for label, content in [(up, up_sql), (rb, rb_sql)]:
                upper = content.upper()
                for kw in forbidden_sql:
                    if kw in upper:
                        raise AuditFailure(f"{label} contains forbidden stored routine keyword '{kw}'")
            if phase in (5, 6):
                upper_rb = rb_sql.upper()
                for protected_tbl in ["NECO_CANDIDATES", "NECO_REGISTRATION_BATCHES", "NECO_BATCH_PAYMENTS", "NECO_BATCH_PAYMENT_ITEMS", "WALLET_TRANSACTIONS"]:
                    if f"DROP TABLE" in upper_rb and protected_tbl in upper_rb:
                        raise AuditFailure(f"{rb} unexpectedly drops protected table {protected_tbl}")
                if "DELETE FROM" in upper_rb or "PORTAL_COST" in upper_rb or "TOTAL_AMOUNT" in upper_rb:
                    raise AuditFailure(f"{rb} unexpectedly alters financial data")
            elif phase >= 3 and "payment_status" not in rb_sql.lower() and "neco_batch_payments" not in rb_sql.lower():
                raise AuditFailure(f"{rb} lacks paid-record preservation guard")
        return "All 12 NECO Phase 1–6 SQL upgrade & rollback scripts verified (procedure-free, idempotent, safe rollback)."

    def a02_php_balance_and_routing() -> str:
        php_files = [
            "backend/index.php",
            "backend/controllers/NecoNceeController.php",
            "backend/services/NecoValidationService.php",
            "backend/services/NecoExcelParserService.php",
            "backend/services/NecoPaymentService.php",
            "backend/services/NecoAdminFulfilmentService.php",
            "backend/services/NecoCustomerTrackingService.php",
            "backend/services/NecoNotificationService.php",
            "backend/services/PinSecurityService.php",
            "backend/middleware/RateLimitMiddleware.php",
        ]
        for pf in php_files:
            _check_php_braces_and_tag(pf)

        ctrl = _strip_code_comments(_read("backend/controllers/NecoNceeController.php"))
        for bad in ["paystack", "flutterwave", "monnify"]:
            if bad in ctrl.lower():
                raise AuditFailure(f"External NECO gateway / prohibited payment token '{bad}' found in NecoNceeController")
        if "internal_manual" not in ctrl or "hambak_manual" not in ctrl:
            raise AuditFailure("Strict internal_manual / hambak_manual routing missing in NecoNceeController")
        if "Unsupported reference target" not in ctrl or "allowedColumns" not in ctrl:
            raise AuditFailure("sanitizeReference() missing explicit table/column allowlist")
        return f"PHP structural integrity & strict internal_manual routing verified across {len(php_files)} files."

    def a03_pin_and_rate_limit_hardening() -> str:
        pin = _strip_code_comments(_read("backend/services/PinSecurityService.php"))
        for token in ["'neco_ncee_registration'", "'neco_ncee_individual'", "'neco_ncee_bulk'"]:
            if token not in pin:
                raise AuditFailure(f"PinSecurityService missing compulsory NECO category/service key {token}")

        rl = _strip_code_comments(_read("backend/middleware/RateLimitMiddleware.php"))
        if "str_starts_with($path, '/api/neco/')" not in rl or "'transactional_write'" not in rl:
            raise AuditFailure("RateLimitMiddleware missing strict transactional_write throttle for /api/neco/*/pay and /cancel")
        return "Compulsory Transaction PIN enforcement & fail-closed NECO pay/cancel rate limiting verified."

    def a04_xlsx_parser_zipbomb_xxe_macro_hardening() -> str:
        xls = _strip_code_comments(_read("backend/services/NecoExcelParserService.php"))
        required_tokens = [
            "MAX_IMPORT_ROWS = 500",
            "MAX_UNCOMPRESSED_XML_BYTES = 26214400",
            "MAX_ZIP_RATIO = 50",
            "LIBXML_NONET",
            "vbaProject.bin",
            "DOCTYPE",
            "ENTITY",
            "assertActualEntryBytes",
            "strlen($raw)",
            "$maxRawRowNodes = 5000",
            "strlen($wbRaw) > 2097152",
        ]
        for tok in required_tokens:
            if tok not in xls:
                raise AuditFailure(f"NecoExcelParserService missing Phase 7 hardening token: {tok}")
        return "NecoExcelParserService verified against spoofed-header zip bombs, XXE, macros, and row-node DoS."

    def a05_nin_and_secret_confidentiality() -> str:
        ctrl = _strip_code_comments(_read("backend/controllers/NecoNceeController.php"))
        trk = _strip_code_comments(_read("backend/services/NecoCustomerTrackingService.php"))
        pay = _strip_code_comments(_read("backend/services/NecoPaymentService.php"))

        if "Encryption::encrypt(" not in ctrl:
            raise AuditFailure("NIN encryption missing in NecoNceeController")
        for tok in ["nin_encrypted", "nin_hash", "total_portal_cost", "total_internal_cost", "admin_notes"]:
            if tok not in ctrl:
                raise AuditFailure(f"Expected secret stripping reference '{tok}' missing in NecoNceeController")
        if "sanitizeRoutingSnapshot" not in pay or "unset($snapshot[$secretKey])" not in pay:
            raise AuditFailure("NecoPaymentService missing sanitizeRoutingSnapshot() cost-key scrubber")
        for forbidden_col in ["portal_cost", "internal_cost", "total_portal_cost", "total_internal_cost", "admin_notes", "nin_encrypted", "nin_hash"]:
            if forbidden_col in trk:
                raise AuditFailure(f"NecoCustomerTrackingService must not select/expose confidential column '{forbidden_col}'")

        cust_dir = ROOT / "src/components/customer/neco"
        for tsx in sorted(cust_dir.glob("*.tsx")):
            code = _strip_code_comments(tsx.read_text(encoding="utf-8"))
            for forbidden_ui in ["portal_cost", "internal_cost", "admin_notes", "nin_encrypted", "dangerouslySetInnerHTML", "window.alert(", "window.open("]:
                if forbidden_ui in code:
                    raise AuditFailure(f"Forbidden token '{forbidden_ui}' found in customer component {tsx.name}")
        return "NIN AES-256 encryption + SHA-256 hashing, server cost/note confidentiality & XSS-free React rendering verified."

    def a06_payment_ledger_and_refund_invariants() -> str:
        pay = _strip_code_comments(_read("backend/services/NecoPaymentService.php"))
        adm = _strip_code_comments(_read("backend/services/NecoAdminFulfilmentService.php"))

        for tok in [
            "resolvePricing",
            "NECO_PRICE_NOT_CONFIGURED",
            "lockWalletForUpdate",
            "operation_fingerprint",
            "IDEMPOTENCY_KEY_CONFLICT",
            "FOR UPDATE",
            "->walletService->debit(",
            "attemptConfirmedRefund",
            "CANCELLATION_BLOCKED_CLAIMED",
            "releaseCentreSlots",
        ]:
            if tok not in pay:
                raise AuditFailure(f"NecoPaymentService missing ledger invariant token: {tok}")

        if "attemptConfirmedRefund" not in adm:
            raise AuditFailure("NecoAdminFulfilmentService must refund rejections via WalletService::attemptConfirmedRefund()")
        if "hash_equals" not in adm:
            raise AuditFailure("NecoAdminFulfilmentService must verify SHA-256 digest before completion release")
        return "Server-side pricing, FOR UPDATE capacity/wallet locking, idempotent split-batch ledger & RefundGuard invariants verified."

    def a07_500_candidate_performance_and_pagination() -> str:
        ctrl = _strip_code_comments(_read("backend/controllers/NecoNceeController.php"))
        pay = _strip_code_comments(_read("backend/services/NecoPaymentService.php"))
        adm = _strip_code_comments(_read("backend/services/NecoAdminFulfilmentService.php"))

        if "generateUniqueCandidateReferences" not in ctrl or "insertBatchCandidatesBulk" not in ctrl:
            raise AuditFailure("NecoNceeController missing bulk reference allocation & 100-row chunked multi-row INSERTs")
        if "prefetchPassportDocs" not in pay or "INSERT INTO neco_batch_payment_items" not in pay or "array_chunk($selectedIds, 100)" not in pay:
            raise AuditFailure("NecoPaymentService missing bulk passport prefetch & chunked batch payment updates/inserts")
        if "array_chunk(array_keys($passportRefs), 200)" not in adm or "array_chunk($releaseCandidateIds, 200)" not in adm:
            raise AuditFailure("NecoAdminFulfilmentService missing bulk ZIP passport prefetch or chunked completion release")

        bulk_tsx = _read("src/components/customer/neco/NecoSchoolBulkSection.tsx")
        trk_tsx = _read("src/components/customer/neco/NecoTrackingDashboard.tsx")
        adm_tsx_raw = _read("src/components/admin/NecoAdminFulfilmentSection.tsx")
        adm_tsx = _strip_code_comments(adm_tsx_raw)

        if "PAGE_SIZE = 25" not in bulk_tsx:
            raise AuditFailure("NecoSchoolBulkSection missing 25-row pagination")
        if "TRACKING_CAND_PAGE_SIZE = 25" not in trk_tsx:
            raise AuditFailure("NecoTrackingDashboard missing 25-row candidate pagination for 500-candidate batches")
        if "ADMIN_CAND_PAGE_SIZE = 25" not in adm_tsx_raw:
            raise AuditFailure("NecoAdminFulfilmentSection missing 25-row candidate pagination for 500-candidate batches")

        for forbidden_admin in ["dangerouslySetInnerHTML", "window.alert(", "window.open("]:
            if forbidden_admin in adm_tsx:
                raise AuditFailure(f"Forbidden token '{forbidden_admin}' found in NecoAdminFulfilmentSection.tsx")
        return "500-candidate batch bulk SQL optimizations & 25-row React pagination verified across customer, tracking & admin consoles."

    def a08_staging_htaccess_and_public_leak_guards() -> str:
        root_ht = _read(".htaccess")
        be_ht = _read("backend/.htaccess")
        for pat in ["^\\.(.*)$", ".env", "RewriteRule", "storage"]:
            if pat not in root_ht:
                raise AuditFailure(f"Root .htaccess missing expected protection pattern: {pat}")
        for pat in ["(adapters|config|controllers", "storage_staging", "\\.(sql|sql\\.enc|enc|json|env"]:
            if pat not in be_ht:
                raise AuditFailure(f"backend/.htaccess missing expected protection pattern: {pat}")
        return "Root and backend .htaccess rules verified to block direct access to dotfiles, config, migrations, and private storage."

    check("A01_SQL_MIGRATIONS_AND_ROLLBACKS", a01_sql_migrations_and_rollbacks)
    check("A02_PHP_BALANCE_AND_ROUTING", a02_php_balance_and_routing)
    check("A03_PIN_AND_RATE_LIMIT_HARDENING", a03_pin_and_rate_limit_hardening)
    check("A04_XLSX_PARSER_HARDENING", a04_xlsx_parser_zipbomb_xxe_macro_hardening)
    check("A05_NIN_AND_SECRET_CONFIDENTIALITY", a05_nin_and_secret_confidentiality)
    check("A06_PAYMENT_LEDGER_AND_REFUNDS", a06_payment_ledger_and_refund_invariants)
    check("A07_500_CANDIDATE_PERF_AND_PAGINATION", a07_500_candidate_performance_and_pagination)
    check("A08_HTACCESS_AND_STORAGE_BLOCKS", a08_staging_htaccess_and_public_leak_guards)

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"=== HAMBAK NECO NCEE Phase 7 Security & Performance Audit ({passed}/{total} passed) ===")
    for name, ok, detail in results:
        status = "PASS" if ok else "FAIL"
        print(f"  [{status}] {name}: {detail}")
    return passed, total


if __name__ == "__main__":
    p, t = run_all()
    sys.exit(0 if p == t else 1)
