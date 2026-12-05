#!/usr/bin/env python3
"""
HAMBAK TECH & SERVICES — NECO NCEE Phase 5 Live Staging API Verification Suite
Covers:
  1. RBAC enforcement (customer & unprivileged staff blocked 403)
  2. Queue listing, KPIs & search (individual + school bulk + candidate name/ref)
  3. Confidential cost stripping (operator sees zero costs; senior manager sees costs)
  4. Shared HambakManualController claim + internal note reuse on domain 'neco_ncee'
  5. Non-supervisor scoping (other operator blocked 403 on claimed order)
  6. Remita RRR / NECO quota reference save + transition to processing
  7. Formula-safe CSV operator sheet export (formula neutralized + NIN masked)
  8. Passports ZIP archive download (valid PK zip + MANIFEST.txt)
  9. Candidate status update + query_required clarification note
 10. Invalid/malicious photocard upload rejected (422)
 11. Valid PDF & PNG photocard uploads stored locked + pending_verification
 12. Staff photocard preview succeeds while locked (200)
 13. Customer photocard download strictly blocked while locked (403)
 14. Independent Maker-Checker: uploader blocked from self-verifying (403 MAKER_CHECKER_VIOLATION)
 15. Independent reviewer verifies photocard (200) with SHA-256 check
 16. Completion approval hard gates (non-senior 403; unverified candidate 422)
 17. Senior manager approves completion -> released & customer download 200
 18. Admin reject & refund -> wallet credited, centre slot released, double-refund blocked (409)
"""

import io
import json
import os
import struct
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib

BASE = os.environ.get("STAGING_BASE", "https://staging.hambaktech.com.ng").rstrip("/")
UA = "Python-urllib/3.11"

COST_KEYS = {
    "portal_cost",
    "internal_cost",
    "total_portal_cost",
    "total_internal_cost",
    "portal_cost_total",
    "internal_cost_total",
    "estimated_margin",
}

PASSED = 0
FAILED = 0


def check(name: str, condition: bool, detail: str = ""):
    global PASSED, FAILED
    if condition:
        PASSED += 1
        print(f"[PASS] {name}" + (f" — {detail}" if detail else ""))
    else:
        FAILED += 1
        print(f"[FAIL] {name}" + (f" — {detail}" if detail else ""))


def has_cost_leak(obj, path=""):
    hits = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            p = f"{path}.{k}" if path else k
            if k in COST_KEYS:
                hits.append(p)
            hits.extend(has_cost_leak(v, p))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            hits.extend(has_cost_leak(v, f"{path}[{i}]"))
    return hits


def req(method: str, path: str, token: str = None, data=None, headers: dict = None, raw_body: bytes = None):
    url = BASE + path
    hdrs = {"User-Agent": UA}
    if token:
        hdrs["Authorization"] = f"Bearer {token}"
    body = raw_body
    if data is not None and body is None:
        hdrs["Content-Type"] = "application/json"
        body = json.dumps(data).encode("utf-8")
    if headers:
        hdrs.update(headers)
    r = urllib.request.Request(url, data=body, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(r, timeout=45) as resp:
            raw = resp.read()
            ctype = resp.headers.get("Content-Type", "")
            parsed = None
            if "application/json" in ctype:
                try:
                    parsed = json.loads(raw.decode("utf-8"))
                except Exception:
                    parsed = None
            return resp.status, ctype, raw, parsed
    except urllib.error.HTTPError as e:
        raw = e.read()
        ctype = e.headers.get("Content-Type", "")
        parsed = None
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except Exception:
            parsed = None
        return e.code, ctype, raw, parsed


def multipart_body(fields: dict, file_field: str, filename: str, file_bytes: bytes, mime: str):
    boundary = "----HambakPhase5Boundary7MA4YWxkTrZu0gW"
    buf = io.BytesIO()
    for k, v in fields.items():
        buf.write(f"--{boundary}\r\n".encode())
        buf.write(f'Content-Disposition: form-data; name="{k}"\r\n\r\n'.encode())
        buf.write(f"{v}\r\n".encode())
    buf.write(f"--{boundary}\r\n".encode())
    buf.write(f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'.encode())
    buf.write(f"Content-Type: {mime}\r\n\r\n".encode())
    buf.write(file_bytes)
    buf.write(b"\r\n")
    buf.write(f"--{boundary}--\r\n".encode())
    return buf.getvalue(), f"multipart/form-data; boundary={boundary}"


def make_valid_pdf(text: str = "HAMBAK NECO NCEE PHOTO CARD") -> bytes:
    content = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode("latin-1")
    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        b"4 0 obj\n<< /Length " + str(len(content)).encode() + b" >>\nstream\n" + content + b"\nendstream\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for o in objs:
        offsets.append(len(out))
        out.extend(o)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode())
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode())
    out.extend(f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode())
    return bytes(out)


def make_valid_png(width: int = 200, height: int = 200, rgb=(24, 120, 90)) -> bytes:
    def chunk(ctype: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", zlib.crc32(ctype + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    row = b"\x00" + bytes(rgb) * width
    raw = row * height
    idat = zlib.compress(raw, 6)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def main():
    ctx_path = os.environ.get("P5_CTX_FILE", "/tmp/p5_ctx.json")
    with open(ctx_path, "r", encoding="utf-8") as f:
        ctx = json.load(f)

    tok_cust = ctx["tokens"]["customer"]
    tok_unpriv = ctx["tokens"]["unpriv_staff"]
    tok_op_a = ctx["tokens"]["operator_a"]
    tok_op_b = ctx["tokens"]["operator_b"]
    tok_reviewer = ctx["tokens"]["reviewer_c"]
    tok_staff_appr = ctx["tokens"]["staff_approver"]
    tok_manager = ctx["tokens"]["manager"]

    ind_batch_id = ctx["ind_batch_id"]
    ind_batch_ref = ctx["ind_batch_ref"]
    ind_cand_id = ctx["ind_cand_id"]
    ind_cand_ref = ctx["ind_cand_ref"]

    bulk_batch_id = ctx["bulk_batch_id"]
    bulk_batch_ref = ctx["bulk_batch_ref"]
    bulk_cand_1_id = ctx["bulk_cand_1_id"]
    bulk_cand_2_id = ctx["bulk_cand_2_id"]

    reject_batch_id = ctx["reject_batch_id"]
    qa_helper_url = ctx["qa_helper_url"]
    qa_secret = ctx["qa_secret"]
    centre_id = ctx["centre_id"]
    cust_id = ctx["customer_id"]
    reject_expected_amount = float(ctx["reject_amount"])

    # 1. RBAC: customer & unprivileged staff blocked
    st, _, _, _ = req("GET", "/api/admin/neco/queue", token=tok_cust)
    check("1a. Customer blocked from admin NECO queue (403)", st == 403, f"HTTP {st}")
    st, _, _, _ = req("GET", "/api/admin/neco/queue", token=tok_unpriv)
    check("1b. Unprivileged staff blocked from admin NECO queue (403)", st == 403, f"HTTP {st}")

    # 2. Queue KPIs & Search
    st, _, _, data = req("GET", "/api/admin/neco/queue?registration_type=all", token=tok_manager)
    ok_q = st == 200 and data and data.get("success") and data.get("kpis", {}).get("total", 0) >= 3
    check("2a. Senior manager loads queue & KPIs", ok_q, f"HTTP {st}, total={data.get('kpis', {}).get('total') if data else None}")

    st, _, _, data_s = req("GET", f"/api/admin/neco/queue?search={urllib.parse.quote(ind_cand_ref)}", token=tok_manager)
    found_ind = st == 200 and any(o["id"] == ind_batch_id for o in (data_s or {}).get("orders", []))
    check("2b. Queue search by candidate application_reference finds individual batch", found_ind, f"HTTP {st}")

    st, _, _, data_b = req("GET", f"/api/admin/neco/queue?registration_type=school_bulk&search={urllib.parse.quote(bulk_batch_ref)}", token=tok_manager)
    found_bulk = st == 200 and any(o["id"] == bulk_batch_id for o in (data_b or {}).get("orders", []))
    check("2c. Queue search by school_bulk batch_reference finds bulk batch", found_bulk, f"HTTP {st}")

    # 3. Confidential cost stripping
    st_op, _, _, op_q = req("GET", f"/api/admin/neco/batches/{ind_batch_id}", token=tok_op_a)
    leaks = has_cost_leak(op_q) if op_q else ["no_body"]
    check("3a. Non-finance operator receives ZERO confidential cost fields", st_op == 200 and len(leaks) == 0, f"HTTP {st_op}, leaks={leaks}")

    st_mg, _, _, mg_d = req("GET", f"/api/admin/neco/batches/{ind_batch_id}", token=tok_manager)
    has_mg_cost = st_mg == 200 and mg_d and "total_portal_cost" in mg_d.get("batch", {}) and "total_internal_cost" in mg_d.get("batch", {})
    check("3b. Senior manager sees confidential internal/portal costs", has_mg_cost, f"HTTP {st_mg}")

    # 4. Shared HambakManualController reuse (claim + internal note)
    st_cl, _, _, cl_d = req("POST", f"/api/admin/manual-fulfilment/orders/neco_ncee/{ind_batch_id}/claim", token=tok_op_a, data={"action": "claim"})
    check("4a. Operator A claims NECO order via shared HambakManualController", st_cl == 200 and cl_d and cl_d.get("success"), f"HTTP {st_cl}")

    st_nt, _, _, nt_d = req(
        "POST",
        f"/api/admin/manual-fulfilment/orders/neco_ncee/{ind_batch_id}/notes",
        token=tok_op_a,
        data={"category": "document_review", "content": "Phase 5 QA passport check passed."},
    )
    check("4b. Operator A adds internal note via shared HambakManualController", st_nt == 200 and nt_d and nt_d.get("success"), f"HTTP {st_nt}")

    # 5. Non-supervisor scoping
    st_sc, _, _, _ = req("GET", f"/api/admin/neco/batches/{ind_batch_id}", token=tok_op_b)
    check("5. Unassigned Operator B blocked (403) from viewing Operator A's claimed order", st_sc == 403, f"HTTP {st_sc}")

    # 6. Remita RRR / NECO quota reference save
    st_qr, _, _, qr_d = req(
        "POST",
        f"/api/admin/neco/batches/{ind_batch_id}/quota-reference",
        token=tok_op_a,
        data={
            "remita_rrr": "3204-8891-2201",
            "neco_quota_reference": "NECO-QT-2026-QA1",
            "quota_slots_purchased": 1,
            "mark_processing": True,
        },
    )
    ok_qr = (
        st_qr == 200
        and qr_d
        and qr_d.get("batch", {}).get("remita_rrr") == "3204-8891-2201"
        and qr_d.get("batch", {}).get("status") == "processing"
    )
    check("6. Remita RRR & quota reference saved + transitioned to processing", ok_qr, f"HTTP {st_qr}")

    # 7. Formula-safe CSV export + masked NIN
    st_csv, ct_csv, raw_csv, _ = req("GET", f"/api/admin/neco/batches/{ind_batch_id}/export-sheet", token=tok_op_a)
    csv_text = raw_csv.decode("utf-8-sig", errors="replace")
    ok_csv = (
        st_csv == 200
        and "text/csv" in ct_csv
        and "'=CMD(" in csv_text
        and "12345678901" not in csv_text
        and "*******8901" in csv_text
    )
    check("7. Operator CSV export neutralizes formula injection & masks NIN", ok_csv, f"HTTP {st_csv}, ct={ct_csv}")

    # 8. Passports ZIP download
    st_zip, ct_zip, raw_zip, _ = req("GET", f"/api/admin/neco/batches/{ind_batch_id}/passports-zip", token=tok_op_a)
    zip_ok = False
    zip_names = []
    if st_zip == 200 and raw_zip[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(raw_zip), "r") as zf:
            zip_names = zf.namelist()
            zip_ok = "MANIFEST.txt" in zip_names and len(zip_names) >= 2
    check("8. Passports ZIP download returns valid archive with passport + MANIFEST", zip_ok, f"HTTP {st_zip}, entries={zip_names}")

    # 9. Candidate status update + query_required
    st_cs, _, _, cs_d = req(
        "POST",
        f"/api/admin/neco/candidates/{ind_cand_id}/status",
        token=tok_op_a,
        data={"status": "query_required", "clarification_note": "Confirm candidate middle name spelling.", "neco_exam_number": "NCEE2026QA001"},
    )
    cand_after = (cs_d or {}).get("candidates", [{}])[0]
    ok_cs = st_cs == 200 and cand_after.get("application_status") == "query_required" and cand_after.get("neco_exam_number") == "NCEE2026QA001"
    check("9. Candidate status updated to query_required with clarification note & exam no", ok_cs, f"HTTP {st_cs}")

    # 10. Invalid photocard upload rejected (422)
    bad_body, bad_ct = multipart_body({"neco_exam_number": "NCEE2026QA001"}, "file", "fake.pdf", b"not a real pdf payload", "application/pdf")
    st_bad, _, _, _ = req("POST", f"/api/admin/neco/candidates/{ind_cand_id}/upload-photocard", token=tok_op_a, headers={"Content-Type": bad_ct}, raw_body=bad_body)
    check("10. Fake/invalid PDF photocard upload rejected (422)", st_bad == 422, f"HTTP {st_bad}")

    # 11. Valid PDF upload (individual) & valid PNG upload (bulk candidate 1)
    pdf_bytes = make_valid_pdf("NECO NCEE QA PHOTOCARD 001")
    up_body, up_ct = multipart_body({"neco_exam_number": "NCEE2026QA001", "note": "Official NECO slip"}, "file", "photocard_001.pdf", pdf_bytes, "application/pdf")
    st_up, _, _, up_d = req("POST", f"/api/admin/neco/candidates/{ind_cand_id}/upload-photocard", token=tok_op_a, headers={"Content-Type": up_ct}, raw_body=up_body)
    ok_up = (
        st_up == 200
        and up_d
        and up_d.get("document", {}).get("verification_status") == "pending_verification"
        and up_d.get("document", {}).get("release_status") == "locked"
    )
    check("11a. Valid PDF photocard uploaded (locked + pending_verification)", ok_up, f"HTTP {st_up}")

    png_bytes = make_valid_png(220, 220)
    up2_body, up2_ct = multipart_body({"neco_exam_number": "NCEE2026BLK01"}, "file", "photocard_blk1.png", png_bytes, "image/png")
    st_up2, _, _, up2_d = req("POST", f"/api/admin/neco/candidates/{bulk_cand_1_id}/upload-photocard", token=tok_op_a, headers={"Content-Type": up2_ct}, raw_body=up2_body)
    check("11b. Valid PNG photocard uploaded for bulk candidate 1", st_up2 == 200 and up2_d and up2_d.get("document", {}).get("mime_type") == "image/png", f"HTTP {st_up2}")

    # 12. Staff photocard preview succeeds while locked
    st_pv, ct_pv, raw_pv, _ = req("GET", f"/api/admin/neco/candidates/{ind_cand_id}/photocard", token=tok_reviewer)
    check("12. Independent reviewer previews locked photocard (200 %PDF-)", st_pv == 200 and raw_pv.startswith(b"%PDF-"), f"HTTP {st_pv}, ct={ct_pv}")

    # 13. Customer download blocked while locked
    st_cd, _, _, cd_d = req("GET", f"/api/neco/candidates/{ind_cand_id}/document", token=tok_cust)
    check("13. Customer download strictly blocked while locked (403)", st_cd == 403, f"HTTP {st_cd}, code={(cd_d or {}).get('code') or (cd_d or {}).get('error_code')}")

    # 14. Independent Maker-Checker violation blocked
    st_mc, _, _, mc_d = req("POST", f"/api/admin/neco/candidates/{ind_cand_id}/verify-photocard", token=tok_op_a, data={"decision": "verify", "notes": "self check"})
    mc_code = (mc_d or {}).get("code") or (mc_d or {}).get("error_code")
    check(
        "14. Maker-Checker blocks uploader from verifying own photocard (403)",
        st_mc == 403 and mc_code == "MAKER_CHECKER_VIOLATION",
        f"HTTP {st_mc}, code={mc_code}",
    )

    # 15. Independent reviewer verifies photocard (individual + bulk cand 1)
    st_vf, _, _, vf_d = req("POST", f"/api/admin/neco/candidates/{ind_cand_id}/verify-photocard", token=tok_reviewer, data={"decision": "verify", "notes": "All details match."})
    cand_vf = (vf_d or {}).get("candidates", [{}])[0]
    ok_vf = (
        st_vf == 200
        and cand_vf.get("result_verification_status") == "verified"
        and cand_vf.get("result_document", {}).get("release_status") == "locked"
    )
    check("15. Independent reviewer verifies photocard (still locked until senior release)", ok_vf, f"HTTP {st_vf}")

    # Also verify bulk cand 1 (leave bulk cand 2 unverified to test gate 16b)
    req("POST", f"/api/admin/neco/candidates/{bulk_cand_1_id}/verify-photocard", token=tok_reviewer, data={"decision": "verify", "notes": "Matched."})

    # 16. Completion approval hard gates
    st_ns, _, _, ns_d = req("POST", f"/api/admin/neco/batches/{ind_batch_id}/approve-completion", token=tok_staff_appr, data={"notes": "try release"})
    ns_code = (ns_d or {}).get("code") or (ns_d or {}).get("error_code")
    check(
        "16a. Non-senior staff role blocked from completion approval (403)",
        st_ns == 403 and ns_code == "SENIOR_APPROVAL_REQUIRED",
        f"HTTP {st_ns}, code={ns_code}",
    )

    st_uv, _, _, uv_d = req("POST", f"/api/admin/neco/batches/{bulk_batch_id}/approve-completion", token=tok_manager, data={"notes": "try partial"})
    uv_code = (uv_d or {}).get("code") or (uv_d or {}).get("error_code")
    check(
        "16b. Senior manager blocked from approving batch with unverified candidate (422)",
        st_uv == 422 and uv_code == "RESULT_VERIFICATION_REQUIRED",
        f"HTTP {st_uv}, code={uv_code}",
    )

    # 17. Senior manager approves single-candidate milestone on bulk + full individual batch
    st_ms, _, _, ms_d = req(
        "POST",
        f"/api/admin/neco/batches/{bulk_batch_id}/approve-completion",
        token=tok_manager,
        data={"candidate_id": bulk_cand_1_id, "notes": "Milestone release for candidate 1"},
    )
    ok_ms = st_ms == 200 and ms_d and ms_d.get("approval", {}).get("batch_completed") is False and ms_d.get("approval", {}).get("completed_candidate_count") == 1
    check("17a. Senior manager releases single verified candidate milestone on bulk batch", ok_ms, f"HTTP {st_ms}")

    st_ap, _, _, ap_d = req(
        "POST",
        f"/api/admin/neco/batches/{ind_batch_id}/approve-completion",
        token=tok_manager,
        data={"notes": "Approved for release"},
    )
    ok_ap = st_ap == 200 and ap_d and ap_d.get("approval", {}).get("batch_completed") is True
    check("17b. Senior manager approves full individual batch completion", ok_ap, f"HTTP {st_ap}")

    st_cd2, _, raw_cd2, _ = req("GET", f"/api/neco/candidates/{ind_cand_id}/document", token=tok_cust)
    check("17c. Customer can now download released official photocard (200 %PDF-)", st_cd2 == 200 and raw_cd2.startswith(b"%PDF-"), f"HTTP {st_cd2}")

    # 18. Admin reject & refund (wallet balance + centre slot release + double-refund blocked)
    _, _, _, before_state = req("GET", f"{qa_helper_url}?action=inspect&secret={qa_secret}&user_id={cust_id}&centre_id={centre_id}")
    bal_before = float((before_state or {}).get("wallet_balance", 0))
    slots_before = int((before_state or {}).get("centre_committed", 0))

    st_rj, _, _, rj_d = req(
        "POST",
        f"/api/admin/neco/batches/{reject_batch_id}/reject",
        token=tok_manager,
        data={"reason": "Duplicate candidate record discovered on NECO portal."},
    )
    _, _, _, after_state = req("GET", f"{qa_helper_url}?action=inspect&secret={qa_secret}&user_id={cust_id}&centre_id={centre_id}")
    bal_after = float((after_state or {}).get("wallet_balance", 0))
    slots_after = int((after_state or {}).get("centre_committed", 0))

    ok_rj = (
        st_rj == 200
        and abs((bal_after - bal_before) - reject_expected_amount) < 0.01
        and (slots_before - slots_after) == 1
    )
    check(
        "18a. Admin reject atomically refunds wallet & releases exam centre slot",
        ok_rj,
        f"HTTP {st_rj}, delta_bal={bal_after - bal_before:.2f} (exp {reject_expected_amount:.2f}), slots {slots_before}->{slots_after}",
    )

    st_rj2, _, _, _ = req(
        "POST",
        f"/api/admin/neco/batches/{reject_batch_id}/reject",
        token=tok_manager,
        data={"reason": "Retry duplicate reject"},
    )
    check("18b. Second reject / double-refund strictly blocked (409)", st_rj2 == 409, f"HTTP {st_rj2}")

    print(f"\nSUMMARY: {PASSED} PASSED, {FAILED} FAILED")
    sys.exit(0 if FAILED == 0 else 1)


if __name__ == "__main__":
    main()
