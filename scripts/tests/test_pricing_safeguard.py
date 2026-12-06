#!/usr/bin/env python3
"""
HAMBAK TECH & SERVICES — Financial Loss Prevention & Pricing Safeguard
Automated Staging Verification Suite (Prompt 1)

Usage (isolated staging ONLY — NEVER point at production):
    STAGING_BASE_URL=https://staging.hambaktech.com.ng \
    STAGING_ADMIN_TOKEN=<jwt> \
    STAGING_CUSTOMER_TOKEN=<jwt> \
    python3 scripts/tests/test_pricing_safeguard.py

Optional:
    TEST_NEG_PLAN_ID=plan_ud_222   (plan temporarily forced below wholesale on staging)
    TEST_POS_PLAN_ID=<id>          (known profitable active plan)
"""

import json
import os
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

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

FORBIDDEN_CUSTOMER_KEYS = {
    "wholesale_cost",
    "provider_cost",
    "internal_fulfilment_cost",
    "expected_margin",
    "provider_wholesale_discount_percent",
}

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
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                return resp.status, json.loads(raw)
            except json.JSONDecodeError:
                return resp.status, {"raw": raw}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(raw)
        except json.JSONDecodeError:
            return e.code, {"raw": raw}


def contains_forbidden_key(obj) -> list:
    found = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in FORBIDDEN_CUSTOMER_KEYS:
                found.append(k)
            found.extend(contains_forbidden_key(v))
    elif isinstance(obj, list):
        for item in obj:
            found.extend(contains_forbidden_key(item))
    return sorted(set(found))


def record(name: str, passed: bool, detail: str = ""):
    results.append((name, passed, detail))
    tag = "PASS" if passed else "FAIL"
    print(f"[{tag}] {name}" + (f" — {detail}" if detail else ""))


def main():
    # 1. RBAC: ordinary customer blocked from admin safeguard overview
    st, body = api_call("GET", "/api/admin/pricing/safeguard/overview", token=CUST_TOKEN)
    record("RBAC: customer gets 403 on safeguard overview", st in (401, 403), f"status={st}")

    # 2. Admin can read safeguard overview
    st, ov = api_call("GET", "/api/admin/pricing/safeguard/overview", token=ADMIN_TOKEN)
    data = ov.get("data", ov) if isinstance(ov, dict) else {}
    record("Admin overview returns summary + airtime + items", st == 200 and "summary" in data and "airtime" in data, f"status={st}")

    # Save original airtime config to restore after tests
    orig_airtime = data.get("airtime", {})
    orig_cust_disc = float(orig_airtime.get("customer_discount_percent", 0.0))
    orig_prov_disc = float(orig_airtime.get("provider_wholesale_discount_percent", 0.0))

    # 3. Admin cannot set customer discount > provider discount without subsidy exception
    st, body = api_call(
        "POST",
        "/api/admin/pricing/safeguard/airtime",
        token=ADMIN_TOKEN,
        body={
            "customer_discount_percent": 1.0,
            "provider_wholesale_discount_percent": 0.0,
            "evidence_note": "QA negative test",
        },
    )
    record("Airtime admin guard blocks 1% cust disc vs 0% prov disc", st == 409, f"status={st}")

    # 4. Admin can set 0% cust disc vs 0% prov disc (break-even)
    st, body = api_call(
        "POST",
        "/api/admin/pricing/safeguard/airtime",
        token=ADMIN_TOKEN,
        body={
            "customer_discount_percent": 0.0,
            "provider_wholesale_discount_percent": 0.0,
            "evidence_note": "QA break-even verified against UlamaData 100% debit",
        },
    )
    record("Airtime 0% cust / 0% prov break-even allowed", st == 200, f"status={st}")

    # 5. Admin can set 1% cust disc when provider discount is verified 3%
    st, body = api_call(
        "POST",
        "/api/admin/pricing/safeguard/airtime",
        token=ADMIN_TOKEN,
        body={
            "customer_discount_percent": 1.0,
            "provider_wholesale_discount_percent": 3.0,
            "evidence_note": "QA simulated 3% provider discount",
        },
    )
    record("Airtime 1% cust / 3% prov (+2% margin) allowed", st == 200, f"status={st}")

    # 6. Subsidy exception lifecycle: approve -> list -> revoke
    st, ex_res = api_call(
        "POST",
        "/api/admin/pricing/safeguard/exceptions",
        token=ADMIN_TOKEN,
        body={
            "service_domain": "airtime",
            "service_key": "airtime:*",
            "service_name": "QA Promo Subsidy",
            "approved_discount_percent": 1.0,
            "max_expected_loss_per_txn": 10.0,
            "reason": "Automated QA verification of promotional subsidy workflow",
        },
    )
    ex_id = (ex_res.get("exception") or ex_res.get("data", {}).get("exception") or {}).get("id", "")
    record("Approve subsidy exception creates record", st == 201 and bool(ex_id), f"status={st}, id={ex_id}")

    if ex_id:
        # With active exception, 1% cust vs 0% prov is permitted
        st, _ = api_call(
            "POST",
            "/api/admin/pricing/safeguard/airtime",
            token=ADMIN_TOKEN,
            body={
                "customer_discount_percent": 1.0,
                "provider_wholesale_discount_percent": 0.0,
                "evidence_note": "QA under approved subsidy exception",
            },
        )
        record("Airtime 1% cust / 0% prov allowed WITH active subsidy exception", st == 200, f"status={st}")

        # Revoke exception
        st, _ = api_call(
            "POST",
            f"/api/admin/pricing/safeguard/exceptions/{ex_id}/revoke",
            token=ADMIN_TOKEN,
            body={"reason": "QA cleanup revocation"},
        )
        record("Revoke subsidy exception succeeds", st == 200, f"status={st}")

        # Immediately test direct airtime purchase while 1% > 0% and exception revoked -> MUST block 409 without leaking costs
        st, blk = api_call(
            "POST",
            "/api/telecom/airtime",
            token=CUST_TOKEN,
            body={"network": "MTN", "phone": "08031234567", "amount": 500},
        )
        leaked = contains_forbidden_key(blk)
        msg_lower = json.dumps(blk).lower()
        cost_leak_text = any(w in msg_lower for w in ("wholesale", "provider_cost", "margin", "ulamadata"))
        record(
            "₦500 airtime blocked (409) when 1% cust disc > 0% prov disc (revoked exception)",
            st == 409 and not leaked and not cost_leak_text,
            f"status={st}, leaked={leaked}",
        )

    # Restore safe break-even 0% / 0% (or original safe config)
    safe_cust = orig_cust_disc if orig_cust_disc <= orig_prov_disc else orig_prov_disc
    api_call(
        "POST",
        "/api/admin/pricing/safeguard/airtime",
        token=ADMIN_TOKEN,
        body={
            "customer_discount_percent": safe_cust,
            "provider_wholesale_discount_percent": orig_prov_disc,
            "evidence_note": "QA restore safe airtime config",
        },
    )

    # 7. Customer-facing telecom plans endpoint omits ALL private cost fields
    st, plans_body = api_call("GET", "/api/telecom/plans", token=CUST_TOKEN)
    leaked = contains_forbidden_key(plans_body)
    record("Customer GET /api/telecom/plans leaks zero private cost fields", st == 200 and not leaked, f"status={st}, leaked={leaked}")

    # 8. Unverified manual services (ic=0) are flagged in admin overview without inventing costs
    items = data.get("items", [])
    unverified = [it for it in items if it.get("pricing_status") == "unverified_cost"]
    record("Admin overview flags unverified manual cost services (ic=0)", len(unverified) >= 1, f"count={len(unverified)}")

    # 9. Concurrent blocked purchase test (no 500 errors, all deterministically rejected)
    neg_plan_id = os.environ.get("TEST_NEG_PLAN_ID", "").strip()
    if neg_plan_id:
        def attempt(i):
            return api_call(
                "POST",
                "/api/telecom/data",
                token=CUST_TOKEN,
                body={"plan_id": neg_plan_id, "phone": "08031234567", "network": "AIRTEL"},
                headers={"X-Idempotency-Key": f"qa-neg-conc-{i}"},
            )[0]

        with ThreadPoolExecutor(max_workers=4) as ex:
            codes = list(ex.map(attempt, range(4)))
        record("Concurrent negative-margin data plan calls all blocked (409)", all(c == 409 for c in codes), f"codes={codes}")

    # 10. Routing mode switch check: manual service with selling_price < wholesale_cost blocked from switching to external
    risk_items = [it for it in items if it.get("service_domain") == "service_catalogue" and it.get("external_mode_loss_risk")]
    if risk_items:
        target_key = risk_items[0]["service_key"]
        st, _ = api_call(
            "PUT",
            f"/api/admin/routing/services/{target_key}",
            token=ADMIN_TOKEN,
            body={"fulfilment_mode": "provider_async", "provider_id": "2sureverify", "reason": "QA negative routing test"},
        )
        record(f"Routing switch to external blocked (409) for {target_key}", st == 409, f"status={st}")

    # Summary
    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\nSUMMARY: {passed}/{total} checks passed.")
    sys.exit(0 if passed == total else 1)


if __name__ == "__main__":
    main()
