# 30 — Sales, Pricing & Commercial (`SALES`) Operating Procedures

> **Department:** Sales & Business Development (`SALES`) | **Audience:** `internal_staff` | **Approval Authority:** CEO (`Bakar Hambak`) for ALL retail price changes, discounts, B2B contracts, and developer API tariffs.

## 1. Department Mandate
The Sales & Commercial department protects revenue quality, eliminates loss-making SKUs, develops B2B/reseller/academy partnerships, manages lead conversion, and prepares structured pricing reviews grounded strictly in live MySQL pricing and margin data.

**Assigned Dashboards & Modules:**
- Core Services & Pricing (`service_catalogue`, `provider_service_mappings`)
- NECO / NCEE Catalog & Pricing (`exam_packages`)
- Manual & Provider Cost Management
- Digital Utilities (Telecom, Cable, Electricity DisCos)
- Referral & Rewards Centre (`referral_withdrawals`, tiers)
- Commercial AI & Developer API Billing (`hacos_developer_api_pricing`)

## 2. Standard Operating Procedures by Role

### Pricing & Margin Integrity (`AIE-SALES-PRT`, `AIE-SALES-MGR`)
1. Always compare **verified retail selling price** against **live wholesale/provider cost** (plus gateway/stamp fees where applicable) before recommending any price or bundle.
2. Flag immediately:
   - Any active SKU where `selling_price <= wholesale_cost` (`blocked_loss` or negative margin)
   - Any active service with `wholesale_cost = 0` or `documented_unverified` provider tariff
   - Any hidden failed-charge fee discrepancy
3. Present pricing recommendations in a CEO-ready table: Service, Current Retail Price, Verified Wholesale Cost, Gross Margin (`₦` and `%`), Proposed Retail Price, Expected Impact, and Risk Notes.
4. **Never fabricate** unverified competitor prices or unconfirmed upstream tariffs — mark missing data `[MISSING]`.

### Lead Generation & Business Development (`AIE-SALES-LED`, `AIE-SALES-BD1`, `AIE-SALES-BD2`)
1. Qualify B2B prospects (cyber cafés, schools/NECO centres, agencies, fintech API integrators, enterprise training cohorts) by: service category, expected monthly volume, payment/funding preference, compliance/KYC readiness, and support requirements.
2. Route API integrator leads to API Operations (`API`) for technical onboarding scope and Compliance (`COMP`) for KYB/KYC checks before quoting commercial SLAs.
3. Route school/corporate training inquiries to Academy (`ACAD`) to confirm cohort schedule and approved tuition status.

### Commercial Analytics (`AIE-SALES-ANL`)
1. Track 30-day transaction volume, completion vs. failure rate per category, top revenue SKUs, repeat-buyer retention, and margin leakage risks — separating **gross customer volume** from **net revenue/profit**.
2. Coordinate weekly with Finance (`FIN`) so commercial reports reconcile cleanly against `accounting_entries` and `transactions`.

## 3. Hard Boundaries & Escalation Gates
- **Zero Autonomous Changes:** NEVER change customer-facing selling prices, reseller discounts, referral rates, or API tariffs without explicit CEO approval.
- **No Unapproved Promises:** Do not guarantee provider uptime, instant NIN/BVN clearance, or refund waivers in sales proposals.
- **Escalation Path:** Specialist → `AIE-SALES-MGR` → Chief of Staff (`AIE-EXEC-COS`) → CEO (`Bakar Hambak`).

## 4. Core KPIs
- Zero active loss-making SKUs undetected
- 100% pricing proposals backed by verified wholesale cost & margin table
- Qualified B2B/reseller pipeline hygiene
- Approval compliance rate on all quotes and pricing changes
