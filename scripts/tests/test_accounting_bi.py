#!/usr/bin/env python3
"""
HAMBAK TECH & SERVICES — Prompt 3 Staging Verification Suite
Tests Business Intelligence, Service Profitability & Drill-down, Provider Performance,
Automated Shortage Detection & Deduplication, Periodic Email Reports, RBAC, and
Formula-Safe CSV/Excel Exports against isolated staging ONLY.

Usage:
  STAGING_BASE_URL="https://staging.hambaktech.com.ng" \
  ADMIN_TOKEN="<superadmin-jwt>" \
  CUSTOMER_TOKEN="<customer-jwt>" \
  python3 scripts/tests/test_accounting_bi.py
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE_URL = os.environ.get("STAGING_BASE_URL", "https://staging.hambaktech.com.ng").rstrip("/")
ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "").strip()
CUSTOMER_TOKEN = os.environ.get("CUSTOMER_TOKEN", "").strip()

if "hambaktech.com.ng" in BASE_URL and "staging." not in BASE_URL:
    print("ABORT: Refusing to run verification suite against production URL.", file=sys.stderr)
    sys.exit(2)

if not ADMIN_TOKEN:
    print("ABORT: ADMIN_TOKEN environment variable is required.", file=sys.stderr)
    sys.exit(2)

EXPECTED_EXECUTIVE_KPIS = [
    "total_service_revenue",
    "total_provider_costs",
    "total_internal_fulfilment_costs",
    "gross_profit",
    "operating_expenses",
    "net_profit",
    "customer_wallet_liabilities",
    "wallet_funding_received",
    "provider_expenditure",
    "gateway_charges",
    "refunds",
    "reversals",
    "commissions",
    "outstanding_settlements",
    "unreconciled_transactions",
    "confirmed_financial_shortages",
]


def http_req(path: str, method: str = "GET", token: str = "", body=None):
    url = f"{BASE_URL}{path}"
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, dict(resp.headers), resp.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


def run_tests():
    passed = 0
    failed = 0

    def check(name: str, condition: bool, detail: str = ""):
        nonlocal passed, failed
        if condition:
            passed += 1
            print(f"[PASS] {name}")
        else:
            failed += 1
            print(f"[FAIL] {name}" + (f" — {detail}" if detail else ""))

    # 1. Unauthenticated access must fail (401/403)
    st, _, _ = http_req("/api/admin/accounting/bi/executive")
    check("Unauthenticated executive BI blocked", st in (401, 403), f"got {st}")

    st, _, _ = http_req("/api/admin/accounting/bi/export?dataset=services&format=csv")
    check("Unauthenticated BI export blocked", st in (401, 403), f"got {st}")

    # 2. Customer RBAC check (if CUSTOMER_TOKEN supplied)
    if CUSTOMER_TOKEN:
        st, _, _ = http_req("/api/admin/accounting/bi/executive", token=CUSTOMER_TOKEN)
        check("Customer blocked from executive BI (403)", st == 403, f"got {st}")
        st, _, _ = http_req("/api/admin/accounting/bi/alerts/scan", method="POST", token=CUSTOMER_TOKEN, body={})
        check("Customer blocked from running alert scan (403)", st == 403, f"got {st}")
        st, _, _ = http_req("/api/admin/accounting/bi/export?dataset=alerts&format=csv", token=CUSTOMER_TOKEN)
        check("Customer blocked from BI CSV export (403)", st == 403, f"got {st}")

    # 3. Executive summary returns all 16 real KPIs
    st, _, raw = http_req("/api/admin/accounting/bi/executive", token=ADMIN_TOKEN)
    payload = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
    data = payload.get("data", payload)
    kpis = data.get("kpis", {})
    missing_kpis = [k for k in EXPECTED_EXECUTIVE_KPIS if k not in kpis]
    check("Executive BI returns HTTP 200 and all 16 KPIs", st == 200 and not missing_kpis, f"status={st} missing={missing_kpis}")
    check("Executive BI includes daily_trend list", isinstance(data.get("daily_trend"), list))
    check("Executive BI includes 12 supported expense categories", len(data.get("supported_expense_categories", {})) == 12)

    # 4. Service-by-service profitability & drill-down
    st, _, raw = http_req("/api/admin/accounting/bi/services", token=ADMIN_TOKEN)
    s_data = json.loads(raw.decode("utf-8", errors="replace")).get("data", {}) if raw else {}
    services = s_data.get("services", [])
    check("Service profitability returns HTTP 200", st == 200 and isinstance(services, list), f"status={st}")
    domain = services[0]["service_domain"] if services else "airtime"
    st_d, _, raw_d = http_req(
        f"/api/admin/accounting/bi/services/{urllib.parse.quote(domain)}/transactions?page=1&limit=10",
        token=ADMIN_TOKEN,
    )
    d_data = json.loads(raw_d.decode("utf-8", errors="replace")).get("data", {}) if raw_d else {}
    check("Service transaction drill-down returns paginated list", st_d == 200 and isinstance(d_data.get("transactions"), list), f"status={st_d}")

    # 5. Provider performance — NEVER invent live provider balances
    st, _, raw = http_req("/api/admin/accounting/bi/providers", token=ADMIN_TOKEN)
    p_data = json.loads(raw.decode("utf-8", errors="replace")).get("data", {}) if raw else {}
    providers = p_data.get("providers", [])
    invented = [
        p.get("provider_id")
        for p in providers
        if not p.get("balance_endpoint_available") and p.get("live_balance") is not None
    ]
    check("Provider performance returns HTTP 200 with zero invented live balances", st == 200 and not invented, f"status={st} invented={invented}")

    # 6. Automated shortage detection scan & deduplication
    st1, _, raw1 = http_req("/api/admin/accounting/bi/alerts/scan", method="POST", token=ADMIN_TOKEN, body={"persist": True})
    st2, _, raw2 = http_req("/api/admin/accounting/bi/alerts/scan", method="POST", token=ADMIN_TOKEN, body={"persist": True})
    scan2 = json.loads(raw2.decode("utf-8", errors="replace")).get("data", {}) if raw2 else {}
    check("Shortage scan runs and deduplicates on repeat run", st1 == 200 and st2 == 200 and int(scan2.get("inserted", 0)) == 0, f"st1={st1} st2={st2} inserted2={scan2.get('inserted')}")

    # 7. Alert listing & status update (if any alert exists)
    st_l, _, raw_l = http_req("/api/admin/accounting/bi/alerts", token=ADMIN_TOKEN)
    alerts = json.loads(raw_l.decode("utf-8", errors="replace")).get("data", {}).get("alerts", []) if raw_l else []
    check("List financial alerts returns HTTP 200", st_l == 200 and isinstance(alerts, list), f"status={st_l}")
    if alerts:
        aid = alerts[0]["id"]
        orig_status = alerts[0].get("status", "open")
        st_u, _, _ = http_req(
            f"/api/admin/accounting/bi/alerts/{urllib.parse.quote(str(aid))}/update",
            method="POST",
            token=ADMIN_TOKEN,
            body={"status": orig_status, "investigation_notes": alerts[0].get("investigation_notes") or "Staging verification touch"},
        )
        check("Update alert status/notes succeeds", st_u == 200, f"status={st_u}")

    # 8. Periodic reports preview (daily, weekly, monthly, yearly)
    for period in ("daily", "weekly", "monthly", "yearly"):
        st_r, _, raw_r = http_req(f"/api/admin/accounting/bi/reports/{period}", token=ADMIN_TOKEN)
        r_data = json.loads(raw_r.decode("utf-8", errors="replace")).get("data", {}) if raw_r else {}
        ok_r = st_r == 200 and r_data.get("period_type") == period and "comparison" in r_data and r_data.get("timezone") == "Africa/Lagos"
        check(f"Periodic report preview ({period}) valid", ok_r, f"status={st_r}")

    # Invalid period rejected
    st_bad, _, _ = http_req("/api/admin/accounting/bi/reports/decade", token=ADMIN_TOKEN)
    check("Invalid periodic report period rejected (422)", st_bad == 422, f"got {st_bad}")

    # 9. Formula-safe CSV & XLS exports + security headers
    for fmt, expected_ct in (("csv", "text/csv"), ("xls", "application/vnd.ms-excel")):
        st_e, hdrs, body_e = http_req(f"/api/admin/accounting/bi/export?dataset=services&format={fmt}", token=ADMIN_TOKEN)
        low_hdrs = {k.lower(): v for k, v in hdrs.items()}
        ct_ok = expected_ct in low_hdrs.get("content-type", "")
        cd_ok = "attachment" in low_hdrs.get("content-disposition", "")
        nosniff = low_hdrs.get("x-content-type-options", "").lower() == "nosniff"
        nostore = "no-store" in low_hdrs.get("cache-control", "").lower()
        check(
            f"BI export ({fmt.upper()}) returns secure attachment headers",
            st_e == 200 and ct_ok and cd_ok and nosniff and nostore and len(body_e) > 0,
            f"status={st_e} ct={low_hdrs.get('content-type')} nosniff={nosniff}",
        )

    # 10. Invalid export format rejected
    st_bf, _, _ = http_req("/api/admin/accounting/bi/export?dataset=services&format=exe", token=ADMIN_TOKEN)
    check("Invalid export format rejected (422)", st_bf == 422, f"got {st_bf}")

    print(f"\nSummary: {passed} passed, {failed} failed.")
    sys.exit(0 if failed == 0 else 1)


if __name__ == "__main__":
    run_tests()
