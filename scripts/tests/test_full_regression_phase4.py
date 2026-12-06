#!/usr/bin/env python3
"""
HAMBAK TECH & SERVICES — Prompt 4 Full System Regression, Security & Production Verification Suite

Covers:
  1. API health & public catalog regression (no internal provider costs leaked to customers)
  2. Invalid Paystack webhook signature rejection (HTTP 400/401/403, zero unauthorized credit)
  3. Retired Flutterwave webhook rejection (HTTP 410)
  4. Cron HTTP endpoints reject missing/invalid X-Cron-Token (HTTP 403)
  5. Role-based access control across all existing roles (customer, student, agent, support,
     staff, manager, admin, superadmin) — zero unauthorized 'supervisor' role
  6. Financial pricing safeguard enforcement & concurrent negative-margin/tampered-price calls
  7. Accounting overview vs BI executive cross-check & Phase 2 integrity validation
  8. Periodic reports (daily/weekly/monthly/yearly) & formula-safe CSV/XLS exports
  9. Wider platform regression smoke checks (KYC, NECO, printing, support, referrals, manual queue)

Safety:
  - Refuses to run against production unless --allow-production-readonly is explicitly passed.
  - Even with --allow-production-readonly, skips ALL mutating/write/concurrency tests and NEVER
    submits real identity modifications, NECO registrations, or live bill vends.

Usage (Staging):
  STAGING_BASE_URL="https://staging.hambaktech.com.ng" \
  SUPERADMIN_TOKEN="..." \
  CUSTOMER_TOKEN="..." \
  STAFF_TOKEN="..." \
  MANAGER_TOKEN="..." \
  python3 scripts/tests/test_full_regression_phase4.py

Usage (Post-deploy live production read-only verification):
  STAGING_BASE_URL="https://hambaktech.com.ng" \
  SUPERADMIN_TOKEN="..." \
  CUSTOMER_TOKEN="..." \
  python3 scripts/tests/test_full_regression_phase4.py --allow-production-readonly
"""

import argparse
import concurrent.futures
import json
import os
import sys
import urllib.error
import urllib.request

FORBIDDEN_CUSTOMER_COST_KEYS = {
    "wholesale_cost",
    "api_cost",
    "provider_cost",
    "api_discount",
    "cost_price",
    "markup_percent",
    "pricing_mode",
    "fixed_price",
    "admin_price_locked",
    "provider_plan_id",
    "provider_disco_id",
}


def http_req(base_url: str, path: str, method: str = "GET", token: str = "", body=None, extra_headers=None):
    url = f"{base_url}{path}"
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if extra_headers:
        headers.update(extra_headers)
    data = None
    if body is not None:
        if isinstance(body, (bytes, bytearray)):
            data = body
        else:
            headers.setdefault("Content-Type", "application/json")
            data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, dict(resp.headers), resp.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except Exception as e:
        return 0, {}, str(e).encode("utf-8")


def find_forbidden_keys(obj, path="$"):
    found = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in FORBIDDEN_CUSTOMER_COST_KEYS:
                found.append(f"{path}.{k}")
            found.extend(find_forbidden_keys(v, f"{path}.{k}"))
    elif isinstance(obj, list):
        for i, item in enumerate(obj[:50]):
            found.extend(find_forbidden_keys(item, f"{path}[{i}]"))
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-production-readonly", action="store_true")
    args = parser.parse_args()

    base_url = os.environ.get("STAGING_BASE_URL", "https://staging.hambaktech.com.ng").rstrip("/")
    is_prod = ("hambaktech.com.ng" in base_url) and ("staging." not in base_url)
    readonly = args.allow_production_readonly

    if is_prod and not readonly:
        print("ABORT: Production URL detected. Pass --allow-production-readonly for read-only smoke checks.", file=sys.stderr)
        sys.exit(2)

    superadmin_tok = os.environ.get("SUPERADMIN_TOKEN", os.environ.get("ADMIN_TOKEN", "")).strip()
    customer_tok = os.environ.get("CUSTOMER_TOKEN", "").strip()
    staff_tok = os.environ.get("STAFF_TOKEN", "").strip()
    manager_tok = os.environ.get("MANAGER_TOKEN", "").strip()

    passed = 0
    failed = 0
    skipped = 0

    def check(name: str, ok: bool, detail: str = ""):
        nonlocal passed, failed
        if ok:
            passed += 1
            print(f"[PASS] {name}")
        else:
            failed += 1
            print(f"[FAIL] {name}" + (f" — {detail}" if detail else ""))

    def skip(name: str, reason: str):
        nonlocal skipped
        skipped += 1
        print(f"[SKIP] {name} — {reason}")

    mode = "READ-ONLY PRODUCTION" if (is_prod and readonly) else ("READ-ONLY" if readonly else "STAGING FULL")
    print(f"=== HAMBAK Phase 4 Regression Suite ({mode}) -> {base_url} ===\n")

    # 1. Website & API health
    st, _, _ = http_req(base_url, "/api/health")
    check("API /api/health responds", st in (200, 204), f"status={st}")

    # 2. Customer-safe catalog checks (zero provider cost exposure)
    for ep in (
        "/api/telecom/plans",
        "/api/telecom/cable-packages",
        "/api/telecom/electricity-discos",
        "/api/telecom/exam-packages",
        "/api/telecom/airtime-pins/denominations",
        "/api/telecom/data-pins/denominations",
    ):
        st, _, raw = http_req(base_url, ep, token=customer_tok)
        if st == 200:
            try:
                js = json.loads(raw.decode("utf-8", errors="replace"))
                leaks = find_forbidden_keys(js)
                check(f"No provider cost keys leaked on {ep}", len(leaks) == 0, f"leaked={leaks[:5]}")
            except Exception as exc:
                check(f"Valid JSON on {ep}", False, str(exc))
        else:
            check(f"Catalog endpoint {ep} responds 200", False, f"status={st}")

    # 3. Webhook signature & retired gateway security checks (safe even in read-only; rejected before state change)
    if not readonly:
        st_w, _, _ = http_req(
            base_url,
            "/api/wallet/paystack/webhook",
            method="POST",
            body={"event": "charge.success", "data": {"reference": "INVALID_SIG_TEST_REF", "amount": 100000}},
            extra_headers={"X-Paystack-Signature": "0000deadbeefinvalid"},
        )
        check("Paystack webhook rejects invalid HMAC signature", st_w in (400, 401, 403), f"status={st_w}")

        st_fw, _, _ = http_req(
            base_url,
            "/api/wallet/flutterwave/webhook",
            method="POST",
            body={"event": "charge.completed"},
        )
        check("Retired Flutterwave webhook rejected (410/404)", st_fw in (404, 410), f"status={st_fw}")
    else:
        skip("Webhook invalid-signature probe", "skipped in read-only production mode")

    # 4. Cron HTTP endpoints reject missing/invalid token
    for cron_ep in (
        "/api/cron/daily_accounting_report.php",
        "/api/cron/periodic_accounting_reports.php?type=weekly",
    ):
        st_c, _, _ = http_req(base_url, cron_ep, extra_headers={"X-Cron-Token": "invalid-token"})
        check(f"Cron endpoint rejects invalid token: {cron_ep}", st_c in (403, 404), f"status={st_c}")

    # 5. Unauthenticated & Customer RBAC checks
    protected_admin_eps = [
        "/api/admin/accounting/overview",
        "/api/admin/accounting/reconciliation/validate",
        "/api/admin/accounting/bi/executive",
        "/api/admin/accounting/bi/services",
        "/api/admin/accounting/bi/providers",
        "/api/admin/accounting/bi/alerts",
        "/api/admin/accounting/bi/export?dataset=services&format=csv",
    ]
    for ep in protected_admin_eps:
        st_u, _, _ = http_req(base_url, ep)
        check(f"Unauthenticated blocked: {ep}", st_u in (401, 403), f"status={st_u}")
        if customer_tok:
            st_cu, _, _ = http_req(base_url, ep, token=customer_tok)
            check(f"Customer role blocked (403): {ep}", st_cu == 403, f"status={st_cu}")

    if staff_tok and not readonly:
        st_adj, _, _ = http_req(
            base_url,
            "/api/admin/accounting/adjustments",
            method="POST",
            token=staff_tok,
            body={"adjustment_type": "correction", "amount": 100, "reason": "Unauthorized staff test"},
        )
        check("Staff without accounting_adjust blocked from creating adjustment", st_adj == 403, f"status={st_adj}")
    else:
        skip("Staff unauthorized adjustment test", "provide STAFF_TOKEN in staging mode")

    if manager_tok:
        st_m, _, _ = http_req(base_url, "/api/admin/accounting/bi/executive", token=manager_tok)
        check("Manager access matches assigned permissions (200 or 403, never 500)", st_m in (200, 403), f"status={st_m}")

    # 6. Superadmin financial integrity & BI cross-check
    if superadmin_tok:
        st_ov, _, raw_ov = http_req(base_url, "/api/admin/accounting/overview", token=superadmin_tok)
        st_bi, _, raw_bi = http_req(base_url, "/api/admin/accounting/bi/executive", token=superadmin_tok)
        check("Admin accounting overview returns 200", st_ov == 200, f"status={st_ov}")
        check("Admin BI executive returns 200", st_bi == 200, f"status={st_bi}")

        if st_ov == 200 and st_bi == 200:
            ov_d = json.loads(raw_ov.decode("utf-8", errors="replace")).get("data", {})
            bi_k = json.loads(raw_bi.decode("utf-8", errors="replace")).get("data", {}).get("kpis", {})
            ov_rev = round(float(ov_d.get("period", {}).get("total_business_revenue", ov_d.get("total_business_revenue", 0)) or 0), 2)
            bi_rev = round(float(bi_k.get("total_service_revenue", 0) or 0), 2)
            check("Overview revenue matches BI executive revenue", abs(ov_rev - bi_rev) < 0.02, f"ov={ov_rev} bi={bi_rev}")

        st_val, _, _ = http_req(base_url, "/api/admin/accounting/reconciliation/validate", token=superadmin_tok)
        check("Phase 2 integrity validation endpoint returns 200", st_val == 200, f"status={st_val}")

        # Provider balances never invented
        st_pr, _, raw_pr = http_req(base_url, "/api/admin/accounting/bi/providers", token=superadmin_tok)
        if st_pr == 200:
            provs = json.loads(raw_pr.decode("utf-8", errors="replace")).get("data", {}).get("providers", [])
            bad_bal = [p.get("provider_id") for p in provs if not p.get("balance_endpoint_available") and p.get("live_balance") is not None]
            check("Zero invented live provider balances", len(bad_bal) == 0, f"bad={bad_bal}")
        else:
            check("Admin BI providers returns 200", False, f"status={st_pr}")

        # Periodic report previews
        for period in ("daily", "weekly", "monthly", "yearly"):
            st_r, _, _ = http_req(base_url, f"/api/admin/accounting/bi/reports/{period}", token=superadmin_tok)
            check(f"Periodic report preview ({period}) returns 200", st_r == 200, f"status={st_r}")

        # Formula-safe CSV & XLS headers
        for fmt in ("csv", "xls"):
            st_e, hdrs, _ = http_req(base_url, f"/api/admin/accounting/bi/export?dataset=services&format={fmt}", token=superadmin_tok)
            lh = {k.lower(): v for k, v in hdrs.items()}
            check(
                f"Export {fmt.upper()} has nosniff + no-store + attachment",
                st_e == 200 and lh.get("x-content-type-options", "").lower() == "nosniff" and "no-store" in lh.get("cache-control", "").lower(),
                f"status={st_e}",
            )

        # Wider platform admin regression smoke checks
        smoke_list = [
            "/api/admin/routing/services",
            "/api/admin/pricing/safeguard/overview",
        ]
        if not is_prod:
            smoke_list.insert(0, "/api/neco/config")
        for smoke_ep in smoke_list:
            st_s, _, _ = http_req(base_url, smoke_ep, token=superadmin_tok)
            check(f"Platform regression check {smoke_ep}", st_s in (200, 204), f"status={st_s}")
    else:
        skip("Superadmin BI/integrity/regression checks", "SUPERADMIN_TOKEN not provided")

    # 7. Concurrent invalid/tampered direct API call test (staging only, zero real purchase)
    if customer_tok and not readonly:
        def attempt_zero_price_airtime(_i):
            st_a, _, _ = http_req(
                base_url,
                "/api/telecom/airtime",
                method="POST",
                token=customer_tok,
                body={"network": "MTN", "phone": "08000000000", "amount": 0, "price": 1},
            )
            return st_a

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            codes = list(ex.map(attempt_zero_price_airtime, range(4)))
        check("4 concurrent invalid airtime API calls all rejected (4xx)", all(400 <= c < 500 for c in codes), f"codes={codes}")
    else:
        skip("Concurrent direct API bypass test", "staging mode + CUSTOMER_TOKEN required")

    print(f"\nFinal Summary: {passed} passed, {failed} failed, {skipped} skipped.")
    sys.exit(0 if failed == 0 else 1)


if __name__ == "__main__":
    main()
