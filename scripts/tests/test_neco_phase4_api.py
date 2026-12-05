#!/usr/bin/env python3
"""
HAMBAK TECH & SERVICES — NECO NCEE Phase 4 Automated API Verification Suite
Tests isolated staging ONLY (NEVER run against production).

Covers:
  T01  Pre-check config & session/centre/unity-college lookup
  T02  Individual quote accuracy & confidential cost non-leakage
  T03  Individual checkout security gates: missing idempotency key (422), invalid PIN (401), insufficient balance shortfall (402)
  T04  Individual checkout success: exact wallet debit, ledger/tx check, centre slot increment, zero internal cost leakage
  T05  Idempotency key replay (HTTP 200, idempotent_replay=true, ZERO second debit) & key conflict on different candidate (HTTP 409)
  T06  Different idempotency key double-pay blocked (HTTP 409 ALREADY_PAID)
  T07  Cross-user IDOR isolation on quote, pay, receipt, and cancel (HTTP 403)
  T08  Individual self-cancel & atomic refund + slot release + double-refund block (HTTP 409)
  T09  Bulk batch: ineligible candidate (missing passport) blocked (422)
  T10  Partial bulk checkout: selects 2 of 3 ready candidates -> splits into new committed pending batch, leaves 1 draft untouched, exact 2x debit, client-sent total ignored
  T11  Bulk idempotency replay (HTTP 200, zero second debit) & payment receipt/list verification (zero internal cost leakage)
  T12  Centre capacity lock (max_capacity overflow -> HTTP 409 CENTRE_CAPACITY_EXCEEDED, zero debit)
  T13  Bulk self-cancel & refund blocked once claimed_by / assigned_to set (HTTP 409), allowed when unclaimed (refunds exact total + releases 2 slots + double-cancel blocked 409)
"""

import argparse
import io
import json
import os
import struct
import sys
import urllib.error
import urllib.request
import uuid
import zlib
from typing import Any, Dict, List, Optional, Tuple

UA = "Python-urllib/3.11"
FORBIDDEN_CUSTOMER_KEYS = {
    "portal_cost",
    "internal_cost",
    "portal_cost_total",
    "internal_cost_total",
    "total_portal_cost",
    "total_internal_cost",
    "internal_fulfilment_cost_per_candidate",
    "admin_notes",
    "provider_cost",
    "cost_price",
}


def make_valid_png(width: int = 200, height: int = 200, rgb: Tuple[int, int, int] = (32, 96, 168)) -> bytes:
    """Generates a valid minimal RGB PNG >= 150x150 using pure stdlib zlib."""
    raw = bytearray()
    row = bytes([rgb[0], rgb[1], rgb[2]]) * width
    for _ in range(height):
        raw.append(0)
        raw.extend(row)

    def chunk(ctype: bytes, data: bytes) -> bytes:
        c = ctype + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 6)) + chunk(b"IEND", b"")


def http_json(
    base_url: str,
    method: str,
    path: str,
    token: Optional[str] = None,
    body: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
) -> Tuple[int, Dict[str, Any]]:
    url = base_url.rstrip("/") + path
    hdrs = {"User-Agent": UA, "Accept": "application/json"}
    if token:
        hdrs["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        hdrs["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw) if raw.strip() else {}
        except Exception:
            parsed = {"raw": raw[:400]}
        return e.code, parsed


def upload_passport(base_url: str, token: str, filename: str, img_bytes: bytes) -> Tuple[int, Dict[str, Any]]:
    boundary = "----HambakNecoP4" + uuid.uuid4().hex[:12]
    buf = io.BytesIO()
    buf.write(f"--{boundary}\r\n".encode())
    buf.write(f'Content-Disposition: form-data; name="passport"; filename="{filename}"\r\n'.encode())
    buf.write(b"Content-Type: image/png\r\n\r\n")
    buf.write(img_bytes)
    buf.write(f"\r\n--{boundary}--\r\n".encode())
    payload = buf.getvalue()
    req = urllib.request.Request(
        base_url.rstrip("/") + "/api/neco/passport/upload",
        data=payload,
        headers={
            "User-Agent": UA,
            "Authorization": f"Bearer {token}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        return e.code, json.loads(raw) if raw.strip().startswith("{") else {"raw": raw[:300]}


def find_forbidden_keys(obj: Any, path: str = "") -> List[str]:
    hits: List[str] = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            cur = f"{path}.{k}" if path else k
            if k in FORBIDDEN_CUSTOMER_KEYS:
                hits.append(cur)
            hits.extend(find_forbidden_keys(v, cur))
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            hits.extend(find_forbidden_keys(item, f"{path}[{idx}]"))
    return hits


def qa_hook(hook_url: str, secret: str, action: str, **kwargs: Any) -> Dict[str, Any]:
    payload = {"secret": secret, "action": action, **kwargs}
    req = urllib.request.Request(
        hook_url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"User-Agent": UA, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def run_suite(args: argparse.Namespace) -> int:
    base = args.base_url.rstrip("/")
    tok_a = args.token_a
    tok_b = args.token_b
    pin_a = args.pin_a
    wrong_pin = "9471" if pin_a != "9471" else "8362"

    results: List[Tuple[str, bool, str]] = []

    def check(name: str, ok: bool, detail: str = "") -> None:
        results.append((name, ok, detail))
        status = "PASS" if ok else "FAIL"
        print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))

    def get_wallet_balance(token: str) -> float:
        st, d = http_json(base, "GET", "/api/wallet/summary", token)
        assert st == 200, f"wallet summary failed {st}: {d}"
        w = d.get("data", d).get("wallet", d.get("data", d))
        return round(float(w.get("balance", d.get("balance", 0))), 2)

    # T01: Pre-check config, session, 6 zones, exam centre
    st, cfg = http_json(base, "GET", "/api/neco/config", tok_a)
    data = cfg.get("data", cfg)
    sessions = data.get("sessions", [])
    open_sessions = [s for s in sessions if s.get("status") in ("open", "late_open")]
    colleges = data.get("unity_colleges", [])
    centres = data.get("exam_centres", [])
    zone_map: Dict[str, str] = {}
    for col in colleges:
        z = col.get("geopolitical_zone")
        if z in ("NC", "NE", "NW", "SE", "SS", "SW") and z not in zone_map:
            zone_map[z] = col["id"]

    active_session = open_sessions[0] if open_sessions else None
    active_centre = None
    if active_session:
        for c in centres:
            if c.get("session_id") == active_session["id"] and c.get("portal_status") in ("open", "nearly_full"):
                active_centre = c
                break
    if not active_centre and centres:
        active_centre = centres[0]

    ok_t01 = st == 200 and active_session is not None and len(zone_map) == 6 and active_centre is not None
    check("T01_CONFIG_AND_PREREQS", ok_t01, f"session={active_session['session_code'] if active_session else None}, zones={len(zone_map)}/6, centre={active_centre['centre_code'] if active_centre else None}")
    if not ok_t01:
        return 1

    # Helper to create a valid individual application with uploaded passport
    def create_ind_app(token: str, surname: str, rgb: Tuple[int, int, int]) -> Dict[str, Any]:
        pst, pres = upload_passport(base, token, f"{surname.lower()}.png", make_valid_png(220, 220, rgb))
        assert pst in (200, 201), f"passport upload failed {pst}: {pres}"
        pdata = pres.get("data", pres)
        pdoc = pdata.get("passport") or pdata.get("document") or pdata
        pref = pdoc.get("document_id") or pdoc.get("id") or pdata.get("document_id") or pdata.get("passport_document_ref")
        assert pref, f"could not extract passport ref from {pres}"
        body = {
            "session_id": active_session["id"],
            "surname": surname,
            "first_name": "Chinedu",
            "middle_name": "QA",
            "gender": "M",
            "date_of_birth": "2014-05-10",
            "state_of_origin": "Lagos",
            "lga_of_origin": "Ikeja",
            "residence_state": "Lagos",
            "residence_lga": "Ikeja",
            "primary_school_name": "QA Primary School",
            "contact_address": "12 Allen Avenue, Ikeja",
            "guardian_name": "Mr QA Guardian",
            "guardian_phone": "08031234567",
            "guardian_email": "qa_guardian@example.com",
            "disability_status": "None",
            "exam_country": "Nigeria",
            "exam_state": active_centre["state"],
            "exam_lga": active_centre["lga"],
            "exam_neighbourhood": "Ikeja GRA",
            "exam_centre_id": active_centre["id"],
            "choice_nc_college_id": zone_map["NC"],
            "choice_ne_college_id": zone_map["NE"],
            "choice_nw_college_id": zone_map["NW"],
            "choice_se_college_id": zone_map["SE"],
            "choice_ss_college_id": zone_map["SS"],
            "choice_sw_college_id": zone_map["SW"],
            "passport_document_ref": pref,
            "declaration_accepted": True,
            "mode": "submit",
        }
        ast, ares = http_json(base, "POST", "/api/neco/applications/individual", token, body, {"X-Idempotency-Key": f"indcr_{uuid.uuid4().hex[:16]}"})
        assert ast in (200, 201), f"create ind app failed {ast}: {ares}"
        adata = ares.get("data", ares)
        return adata["application"]

    app1 = create_ind_app(tok_a, "AdeyemiP4One", (40, 100, 180))
    app2 = create_ind_app(tok_a, "AdeyemiP4Two", (120, 80, 160))

    # T02: Individual quote accuracy & zero confidential cost leakage
    st, qres = http_json(base, "GET", f"/api/neco/applications/{app1['id']}/quote", tok_a)
    q = qres.get("data", qres).get("quote", {})
    leaks = find_forbidden_keys(qres)
    unit_ind = float(q.get("unit_price", 0))
    check(
        "T02_INDIVIDUAL_QUOTE_AND_CONFIDENTIALITY",
        st == 200 and unit_ind > 0 and q.get("eligible") is True and len(leaks) == 0,
        f"unit_price={unit_ind}, eligible={q.get('eligible')}, leaks={leaks}",
    )

    # T03: Security gates (missing idempotency key 422, invalid PIN 401, insufficient balance 402)
    st_no_key, _ = http_json(base, "POST", f"/api/neco/applications/{app1['id']}/pay", tok_a, {"transaction_pin": pin_a})
    st_bad_pin, r_bad_pin = http_json(
        base, "POST", f"/api/neco/applications/{app1['id']}/pay", tok_a,
        {"transaction_pin": wrong_pin},
        {"X-Idempotency-Key": f"badpin_{uuid.uuid4().hex[:12]}"},
    )
    # Set User A balance below unit_ind via QA hook
    qa_hook(args.qa_hook_url, args.qa_secret, "set_balance", email=args.email_a, balance=round(max(0.0, unit_ind - 500.0), 2))
    st_insuf, r_insuf = http_json(
        base, "POST", f"/api/neco/applications/{app1['id']}/pay", tok_a,
        {"transaction_pin": pin_a},
        {"X-Idempotency-Key": f"insuf_{uuid.uuid4().hex[:12]}"},
    )
    insuf_data = r_insuf.get("errors") or r_insuf.get("data") or {}
    check(
        "T03_INDIVIDUAL_SECURITY_GATES",
        st_no_key == 422 and st_bad_pin == 401 and st_insuf == 402 and float(insuf_data.get("shortfall", 0)) > 0,
        f"no_key={st_no_key}, bad_pin={st_bad_pin}, insuf={st_insuf}, shortfall={insuf_data.get('shortfall')}",
    )

    # Fund User A with ample balance (10x individual price)
    start_bal = round(unit_ind * 10, 2)
    qa_hook(args.qa_hook_url, args.qa_secret, "set_balance", email=args.email_a, balance=start_bal)
    centre_before = int(qa_hook(args.qa_hook_url, args.qa_secret, "get_centre", centre_id=active_centre["id"])["committed"])

    # T04: Individual checkout success + exact wallet debit + centre increment + no cost leakage
    ind_idemp = f"necoind_{uuid.uuid4().hex[:16]}"
    st_pay, r_pay = http_json(
        base, "POST", f"/api/neco/applications/{app1['id']}/pay", tok_a,
        {"transaction_pin": pin_a, "total_amount": 1.00},  # spoofed total MUST be ignored!
        {"X-Idempotency-Key": ind_idemp},
    )
    pdata = r_pay.get("data", r_pay)
    receipt1 = pdata.get("payment", {})
    bal_after_1 = get_wallet_balance(tok_a)
    centre_after_1 = int(qa_hook(args.qa_hook_url, args.qa_secret, "get_centre", centre_id=active_centre["id"])["committed"])
    leaks_pay = find_forbidden_keys(r_pay)
    check(
        "T04_INDIVIDUAL_PAY_ATOMIC_AND_SPOOF_IGNORED",
        st_pay == 200
        and round(float(receipt1.get("total_amount", 0)), 2) == unit_ind
        and round(start_bal - bal_after_1, 2) == unit_ind
        and centre_after_1 == centre_before + 1
        and len(leaks_pay) == 0,
        f"status={st_pay}, ref={receipt1.get('payment_reference')}, debited={round(start_bal - bal_after_1, 2)}/{unit_ind}, centre={centre_before}->{centre_after_1}, leaks={leaks_pay}",
    )

    # T05: Idempotency replay (200, zero second debit) + conflict when same key used for app2 (409)
    st_rep, r_rep = http_json(
        base, "POST", f"/api/neco/applications/{app1['id']}/pay", tok_a,
        {"transaction_pin": pin_a},
        {"X-Idempotency-Key": ind_idemp},
    )
    bal_after_rep = get_wallet_balance(tok_a)
    rep_data = r_rep.get("data", r_rep)
    st_conf, _ = http_json(
        base, "POST", f"/api/neco/applications/{app2['id']}/pay", tok_a,
        {"transaction_pin": pin_a},
        {"X-Idempotency-Key": ind_idemp},
    )
    check(
        "T05_IDEMPOTENCY_REPLAY_AND_CONFLICT",
        st_rep == 200
        and rep_data.get("idempotent_replay") is True
        and rep_data.get("payment", {}).get("payment_reference") == receipt1.get("payment_reference")
        and bal_after_rep == bal_after_1
        and st_conf == 409,
        f"replay={st_rep} (flag={rep_data.get('idempotent_replay')}), bal_unchanged={bal_after_rep == bal_after_1}, conflict={st_conf}",
    )

    # T06: Different idempotency key double-pay blocked (409 ALREADY_PAID)
    st_dbl, _ = http_json(
        base, "POST", f"/api/neco/applications/{app1['id']}/pay", tok_a,
        {"transaction_pin": pin_a},
        {"X-Idempotency-Key": f"necodbl_{uuid.uuid4().hex[:16]}"},
    )
    bal_after_dbl = get_wallet_balance(tok_a)
    check("T06_DOUBLE_PAY_DIFFERENT_KEY_BLOCKED", st_dbl == 409 and bal_after_dbl == bal_after_1, f"status={st_dbl}, bal_unchanged={bal_after_dbl == bal_after_1}")

    # T07: Cross-user IDOR isolation (User B tries to quote/pay/receipt/cancel User A's application)
    st_ib_q, _ = http_json(base, "GET", f"/api/neco/applications/{app1['id']}/quote", tok_b)
    st_ib_p, _ = http_json(base, "POST", f"/api/neco/applications/{app1['id']}/pay", tok_b, {"transaction_pin": pin_a}, {"X-Idempotency-Key": f"idor_{uuid.uuid4().hex[:12]}"})
    st_ib_r, _ = http_json(base, "GET", f"/api/neco/payments/{receipt1.get('payment_reference')}", tok_b)
    st_ib_c, _ = http_json(base, "POST", f"/api/neco/applications/{app1['id']}/cancel", tok_b, {"reason": "idor"})
    check(
        "T07_IDOR_ISOLATION_403",
        st_ib_q == 403 and st_ib_p == 403 and st_ib_r == 403 and st_ib_c == 403,
        f"quote={st_ib_q}, pay={st_ib_p}, receipt={st_ib_r}, cancel={st_ib_c}",
    )

    # T08: Individual self-cancel & atomic refund + slot release + double-refund blocked (409)
    st_can, r_can = http_json(base, "POST", f"/api/neco/applications/{app1['id']}/cancel", tok_a, {"reason": "QA cancel test"})
    bal_after_can = get_wallet_balance(tok_a)
    centre_after_can = int(qa_hook(args.qa_hook_url, args.qa_secret, "get_centre", centre_id=active_centre["id"])["committed"])
    st_can2, _ = http_json(base, "POST", f"/api/neco/applications/{app1['id']}/cancel", tok_a, {"reason": "QA double cancel"})
    bal_after_can2 = get_wallet_balance(tok_a)
    check(
        "T08_INDIVIDUAL_CANCEL_REFUND_AND_DOUBLE_GUARD",
        st_can == 200
        and bal_after_can == start_bal
        and centre_after_can == centre_before
        and st_can2 == 409
        and bal_after_can2 == start_bal,
        f"cancel={st_can}, bal={bal_after_can}/{start_bal}, centre={centre_after_can}/{centre_before}, second_cancel={st_can2}",
    )

    # Setup School Profile + Bulk Batch with 4 candidates (3 ready + 1 missing passport)
    http_json(
        base, "POST", "/api/neco/school-profile", tok_a,
        {
            "school_name": "QA Phase 4 Model Primary",
            "school_type": "private_primary",
            "contact_person": "Mrs QA Principal",
            "phone_number": "08039876543",
            "email": args.email_a,
            "country": "Nigeria",
            "state": "Lagos",
            "lga": "Ikeja",
            "address": "1 QA School Close, Ikeja",
        },
    )
    st_b, r_b = http_json(
        base, "POST", "/api/neco/batches", tok_a,
        {"session_id": active_session["id"], "batch_title": "QA Phase 4 Bulk Cohort"},
    )
    assert st_b in (200, 201), f"create batch failed {st_b}: {r_b}"
    batch_id = r_b.get("data", r_b)["batch"]["id"]

    cand_payloads = []
    for idx in range(4):
        pref = None
        if idx < 3:
            pst, pres = upload_passport(base, tok_a, f"blk_{idx}.png", make_valid_png(210, 210, (20 + idx * 45, 110, 140)))
            assert pst in (200, 201), f"bulk passport upload failed {pst}: {pres}"
            pdata_b = pres.get("data", pres)
            pdoc = pdata_b.get("passport") or pdata_b.get("document") or pdata_b
            pref = pdoc.get("document_id") or pdoc.get("id") or pdata_b.get("document_id") or pdata_b.get("passport_document_ref")
            assert pref, f"could not extract bulk passport ref from {pres}"
        cand_payloads.append({
            "serial_no": f"P4-{idx + 1:03d}",
            "surname": f"BulkCand{idx + 1}",
            "first_name": "Tunde",
            "gender": "M" if idx % 2 == 0 else "F",
            "date_of_birth": "2014-03-15",
            "state_of_origin": "Lagos",
            "lga_of_origin": "Ikeja",
            "primary_school_name": "QA Phase 4 Model Primary",
            "contact_address": "1 QA School Close",
            "guardian_name": f"Guardian {idx + 1}",
            "guardian_phone": f"0803000000{idx}",
            "exam_country": "Nigeria",
            "exam_state": active_centre["state"],
            "exam_lga": active_centre["lga"],
            "exam_centre_id": active_centre["id"],
            "choice_nc_college_id": zone_map["NC"],
            "choice_ne_college_id": zone_map["NE"],
            "choice_nw_college_id": zone_map["NW"],
            "choice_se_college_id": zone_map["SE"],
            "choice_ss_college_id": zone_map["SS"],
            "choice_sw_college_id": zone_map["SW"],
            "passport_document_ref": pref,
        })

    st_ac, r_ac = http_json(base, "POST", f"/api/neco/batches/{batch_id}/candidates", tok_a, {"candidates": cand_payloads})
    assert st_ac in (200, 201), f"add candidates failed {st_ac}: {r_ac}"
    st_lc, r_lc = http_json(base, "GET", f"/api/neco/batches/{batch_id}/candidates", tok_a)
    cands = r_lc.get("data", r_lc).get("candidates", [])
    ready_ids = [c["id"] for c in cands if c.get("passport_document_ref")]
    no_photo_ids = [c["id"] for c in cands if not c.get("passport_document_ref")]
    assert len(ready_ids) == 3 and len(no_photo_ids) == 1, f"Expected 3 ready + 1 no-photo, got {len(ready_ids)}/{len(no_photo_ids)}"

    # T09: Explicitly selecting missing-passport candidate blocked (422)
    st_inel, _ = http_json(
        base, "POST", f"/api/neco/batches/{batch_id}/pay", tok_a,
        {"transaction_pin": pin_a, "candidate_ids": [ready_ids[0], no_photo_ids[0]]},
        {"X-Idempotency-Key": f"blk_inel_{uuid.uuid4().hex[:12]}"},
    )
    check("T09_BULK_INELIGIBLE_CANDIDATE_BLOCKED_422", st_inel == 422, f"status={st_inel}")

    # T10: Partial bulk checkout (2 of 4 candidates) -> splits into new committed pending batch, leaves 2 drafts untouched
    st_bq, r_bq = http_json(base, "POST", f"/api/neco/batches/{batch_id}/checkout-quote", tok_a, {"candidate_ids": ready_ids[:2]})
    bq = r_bq.get("data", r_bq).get("quote", {})
    unit_bulk = float(bq.get("unit_price", 0))
    expected_bulk_total = round(unit_bulk * 2, 2)
    bal_before_bulk = get_wallet_balance(tok_a)
    blk_idemp = f"necoblk_{uuid.uuid4().hex[:16]}"
    st_bp, r_bp = http_json(
        base, "POST", f"/api/neco/batches/{batch_id}/pay", tok_a,
        {"transaction_pin": pin_a, "candidate_ids": ready_ids[:2], "total_amount": 5.00},
        {"X-Idempotency-Key": blk_idemp},
    )
    bp_data = r_bp.get("data", r_bp)
    blk_receipt = bp_data.get("payment", {})
    committed_batch_id = (bp_data.get("committed_batch") or {}).get("id")
    src_batch = bp_data.get("source_batch") or {}
    bal_after_bulk = get_wallet_balance(tok_a)
    centre_after_bulk = int(qa_hook(args.qa_hook_url, args.qa_secret, "get_centre", centre_id=active_centre["id"])["committed"])
    leaks_bulk = find_forbidden_keys(r_bp)
    check(
        "T10_PARTIAL_BULK_SPLIT_ATOMIC_PAY",
        st_bq == 200
        and bq.get("will_split_batch") is True
        and st_bp == 200
        and bp_data.get("was_split") is True
        and committed_batch_id is not None
        and committed_batch_id != batch_id
        and int(src_batch.get("candidate_count", -1)) == 2
        and src_batch.get("status") == "draft"
        and round(bal_before_bulk - bal_after_bulk, 2) == expected_bulk_total
        and centre_after_bulk == centre_before + 2
        and len(leaks_bulk) == 0,
        f"split={bp_data.get('was_split')}, debited={round(bal_before_bulk - bal_after_bulk, 2)}/{expected_bulk_total}, src_rem={src_batch.get('candidate_count')}, centre={centre_before}->{centre_after_bulk}, leaks={leaks_bulk}",
    )

    # T11: Bulk idempotency replay + payment list & receipt confidentiality
    st_brep, r_brep = http_json(
        base, "POST", f"/api/neco/batches/{batch_id}/pay", tok_a,
        {"transaction_pin": pin_a, "candidate_ids": ready_ids[:2]},
        {"X-Idempotency-Key": blk_idemp},
    )
    st_plist, r_plist = http_json(base, "GET", "/api/neco/payments", tok_a)
    st_prec, r_prec = http_json(base, "GET", f"/api/neco/payments/{blk_receipt.get('payment_reference')}", tok_a)
    leaks_hist = find_forbidden_keys(r_plist) + find_forbidden_keys(r_prec)
    bal_after_brep = get_wallet_balance(tok_a)
    check(
        "T11_BULK_REPLAY_AND_RECEIPT_CONFIDENTIALITY",
        st_brep == 200
        and r_brep.get("data", r_brep).get("idempotent_replay") is True
        and bal_after_brep == bal_after_bulk
        and st_plist == 200
        and st_prec == 200
        and len(r_prec.get("data", r_prec).get("payment", {}).get("items", [])) == 2
        and len(leaks_hist) == 0,
        f"replay={st_brep}, bal_ok={bal_after_brep == bal_after_bulk}, items=2, leaks={leaks_hist}",
    )

    # T12: Centre capacity cap overflow (set max_capacity = current committed -> paying app2 must return 409)
    orig_cap = qa_hook(args.qa_hook_url, args.qa_secret, "get_centre", centre_id=active_centre["id"])["max_capacity"]
    qa_hook(args.qa_hook_url, args.qa_secret, "set_centre_cap", centre_id=active_centre["id"], max_capacity=centre_after_bulk, portal_status="open")
    try:
        st_cap, _ = http_json(
            base, "POST", f"/api/neco/applications/{app2['id']}/pay", tok_a,
            {"transaction_pin": pin_a},
            {"X-Idempotency-Key": f"cap_{uuid.uuid4().hex[:14]}"},
        )
        bal_after_cap = get_wallet_balance(tok_a)
    finally:
        qa_hook(args.qa_hook_url, args.qa_secret, "set_centre_cap", centre_id=active_centre["id"], max_capacity=orig_cap, portal_status="open")
    check("T12_CENTRE_CAPACITY_OVERFLOW_409", st_cap == 409 and bal_after_cap == bal_after_bulk, f"status={st_cap}, bal_unchanged={bal_after_cap == bal_after_bulk}")

    # T13: Bulk cancel blocked when claimed_by set (409), succeeds when unclaimed (refunds 2x + releases 2 slots + double-cancel 409)
    qa_hook(args.qa_hook_url, args.qa_secret, "set_batch_claimed", batch_id=committed_batch_id, claimed_by="qa-staff-lock")
    st_blk_claimed, _ = http_json(base, "POST", f"/api/neco/batches/{committed_batch_id}/cancel", tok_a, {"reason": "should fail"})
    qa_hook(args.qa_hook_url, args.qa_secret, "set_batch_claimed", batch_id=committed_batch_id, claimed_by=None)
    st_blk_can, r_blk_can = http_json(base, "POST", f"/api/neco/batches/{committed_batch_id}/cancel", tok_a, {"reason": "QA batch refund"})
    bal_final = get_wallet_balance(tok_a)
    centre_final = int(qa_hook(args.qa_hook_url, args.qa_secret, "get_centre", centre_id=active_centre["id"])["committed"])
    st_blk_can2, _ = http_json(base, "POST", f"/api/neco/batches/{committed_batch_id}/cancel", tok_a, {"reason": "double cancel"})
    bal_final2 = get_wallet_balance(tok_a)
    check(
        "T13_BULK_CANCEL_CLAIM_GUARD_AND_REFUND",
        st_blk_claimed == 409
        and st_blk_can == 200
        and bal_final == start_bal
        and centre_final == centre_before
        and st_blk_can2 == 409
        and bal_final2 == start_bal,
        f"claimed_block={st_blk_claimed}, cancel={st_blk_can}, bal={bal_final}/{start_bal}, centre={centre_final}/{centre_before}, second={st_blk_can2}",
    )

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\nSUMMARY: {passed}/{total} PASSED")
    return 0 if passed == total else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="HAMBAK NECO NCEE Phase 4 Staging API Test Suite")
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--token-a", required=True)
    parser.add_argument("--token-b", required=True)
    parser.add_argument("--email-a", required=True)
    parser.add_argument("--pin-a", required=True)
    parser.add_argument("--qa-hook-url", required=True)
    parser.add_argument("--qa-secret", required=True)
    args = parser.parse_args()
    if "hambaktech.com.ng" in args.base_url and "staging." not in args.base_url:
        print("REFUSED: Never run Phase 4 QA suite against production!", file=sys.stderr)
        return 2
    return run_suite(args)


if __name__ == "__main__":
    sys.exit(main())
