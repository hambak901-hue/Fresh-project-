#!/usr/bin/env python3
"""
HAMBAK TECH & SERVICES — Accounting Repair & Historical Reconciliation
Automated Staging Verification Suite (Prompt 2)

Usage (isolated staging ONLY — NEVER run against production):
    STAGING_BASE_URL=https://staging.hambaktech.com.ng \
    STAGING_ADMIN_TOKEN=<jwt> \
    STAGING_CUSTOMER_TOKEN=<jwt> \
    python3 scripts/tests/test_accounting_reconciliation.py
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request

BASE_URL = os.environ.get("STAGING_BASE_URL", "https://staging.hambaktech.com.ng").rstrip("/")
ADMIN_TOKEN = os.environ.get("STAGING_ADMIN_TOKEN", "").strip()
CUST_TOKEN = os.environ.get("STAGING_CUSTOMER_TOKEN", "").strip()
USER_AGENT = "Python-urllib/3.11"

if "staging." not in BASE_URL:
    print("ABORT: Refusing to run automated test suite against non-staging URL:", BASE_URL)
    sys.exit(2)

if not ADMIN_TOKEN or not CUST_TOKEN:
    print("Missing STAGING_ADMIN_TOKEN or STAGING_CUSTOMER_TOKEN environment variables.")
    sys.exit(2)

results = []


def api_call(method: str, path: str, token: str = "", body=None, headers=None):
    url = f"{BASE_URL}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("User-Agent", USER_AGENT)
    req.add_header("Accept", "application/json")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    if headers:
        for k, v in headers.items():
            req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(raw)
        except json.JSONDecodeError:
            return e.code, {"raw": raw}


def record(name: str, passed: bool, detail: str = ""):
    results.append((name, passed, detail))
    print(f"[{'PASS' if passed else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""))


def main():
    # 1. RBAC: ordinary customer blocked from reconciliation & adjustments
    st, _ = api_call("GET", "/api/admin/accounting/reconciliation/full", token=CUST_TOKEN)
    record("RBAC: customer gets 403 on full reconciliation", st in (401, 403), f"status={st}")

    st, _ = api_call("POST", "/api/admin/accounting/adjustments", token=CUST_TOKEN, body={})
    record("RBAC: customer gets 403 on create adjustment", st in (401, 403), f"status={st}")

    # 2. Full A–J reconciliation returns all 10 sections
    st, full = api_call("GET", "/api/admin/accounting/reconciliation/full", token=ADMIN_TOKEN)
    d = full.get("data", full) if isinstance(full, dict) else {}
    expected_keys = [
        "A_wallets_vs_ledger",
        "B_deductions_vs_orders",
        "C_revenue_vs_charges",
        "D_provider_expenditure",
        "E_paystack_funding",
        "F_refund_reconciliation",
        "G_commissions",
        "H_entries_vs_transactions",
        "I_cost_separation_and_manual",
        "J_business_expenses",
        "integrity_validation",
    ]
    record("Full reconciliation returns A–J + integrity", st == 200 and all(k in d for k in expected_keys), f"status={st}")

    # 3. Integrity validation endpoint works & wallet funding is NOT revenue
    st, val = api_call("GET", "/api/admin/accounting/reconciliation/validate", token=ADMIN_TOKEN)
    vd = val.get("data", val) if isinstance(val, dict) else {}
    checks = {c["code"]: c["passed"] for c in vd.get("checks", [])}
    record("Integrity endpoint reports WALLET_FUNDING_IS_LIABILITY = True", st == 200 and checks.get("WALLET_FUNDING_IS_LIABILITY") is True, f"status={st}")

    # 4. Reject unexplained balancing figure (short reason / missing evidence)
    st, _ = api_call(
        "POST",
        "/api/admin/accounting/adjustments",
        token=ADMIN_TOKEN,
        body={
            "original_reference": "QA-REF-001",
            "adjustment_type": "revenue_correction",
            "account_affected": "REVENUE_WEBSITE",
            "original_amount": 100,
            "corrected_amount": 200,
            "reason": "plug",
            "supporting_evidence": "",
        },
    )
    record("Rejects unexplained balancing-figure adjustment (422)", st == 422, f"status={st}")

    # 5. Reject mismatched cost_separation split
    st, _ = api_call(
        "POST",
        "/api/admin/accounting/adjustments",
        token=ADMIN_TOKEN,
        body={
            "original_reference": "QA-REF-SPLIT",
            "adjustment_type": "cost_separation",
            "account_affected": "COST_EXTERNAL_PROVIDER",
            "original_amount": 500,
            "corrected_amount": 500,
            "external_provider_cost": 200,
            "internal_fulfilment_cost": 100,
            "reason": "QA verifying mismatched cost split is rejected",
            "supporting_evidence": "QA-RECEIPT-001",
        },
    )
    record("Rejects cost_separation whose split != corrected_amount (422)", st == 422, f"status={st}")

    # 6. Idempotent adjustment creation -> approve -> double-approve blocked -> void -> audit logs
    idemp = f"qa-adj-{int(time.time())}"
    payload = {
        "original_reference": f"QA-ORIG-{int(time.time())}",
        "adjustment_type": "refund_correction",
        "account_affected": "REVENUE_WEBSITE",
        "original_amount": -500.0,
        "corrected_amount": 0.0,
        "discrepancy_classification": "accounting_distortion",
        "reason": "QA verification of controlled adjustment lifecycle (will be voided)",
        "supporting_evidence": "QA-SYNTHETIC-TEST-LOG",
        "idempotency_key": idemp,
    }
    st1, r1 = api_call("POST", "/api/admin/accounting/adjustments", token=ADMIN_TOKEN, body=payload)
    adj1 = r1.get("adjustment") or r1.get("data", {}).get("adjustment") or {}
    adj_id = adj1.get("id", "")
    record("Create controlled adjustment returns 201", st1 == 201 and bool(adj_id), f"status={st1}, id={adj_id}")

    st2, r2 = api_call("POST", "/api/admin/accounting/adjustments", token=ADMIN_TOKEN, body=payload)
    adj2 = r2.get("adjustment") or r2.get("data", {}).get("adjustment") or {}
    record("Idempotency prevents duplicate adjustment creation", st2 == 200 and adj2.get("id") == adj_id, f"status={st2}")

    if adj_id:
        st, _ = api_call("POST", f"/api/admin/accounting/adjustments/{adj_id}/approve", token=ADMIN_TOKEN, body={"note": "QA approve"})
        record("Approve & post adjustment succeeds (200)", st == 200, f"status={st}")

        st, _ = api_call("POST", f"/api/admin/accounting/adjustments/{adj_id}/approve", token=ADMIN_TOKEN, body={"note": "QA duplicate approve"})
        record("Double-approval rejected (409)", st == 409, f"status={st}")

        st, _ = api_call("POST", f"/api/admin/accounting/adjustments/{adj_id}/void", token=ADMIN_TOKEN, body={"reason": "QA cleanup void"})
        record("Void adjustment & reverse linked entry succeeds (200)", st == 200, f"status={st}")

        st, logs_res = api_call("GET", f"/api/admin/accounting/adjustments/{adj_id}/logs", token=ADMIN_TOKEN)
        logs = logs_res.get("logs") or logs_res.get("data", {}).get("logs") or []
        actions = [l.get("action") for l in logs]
        record("Audit trail captures created -> posted -> voided", st == 200 and len(actions) >= 3, f"actions={actions}")

    passed = sum(1 for _, ok, _ in results if ok)
    print(f"\nSUMMARY: {passed}/{len(results)} checks passed.")
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
