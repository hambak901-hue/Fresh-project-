# 23 — Cross-Department Dependencies & System Quality Audit

> **Last Audited:** `2026-12-19` | **Scope:** Internal / Executive (`internal_staff`) | **Evidence:** Live production DB + codebase inspection.

## 1. Cross-Department Operational Dependency Map
| Business Flow | End-to-End Dependency Chain | Failure Impact |
|---|---|---|
| **Wallet Funding (Paystack / DVA / Manual)** | Customer Portal → Paystack/DVA → Wallet Ledger → `transactions` → `accounting_entries` → Email/Push Notification → Reconciliation (`FIN`) → Support Tickets (`CS`) | Debited-not-credited tickets, liability drift, reconciliation variance |
| **NIN & BVN Identity Services** | Customer Portal → KYC/PIN Gate → `FulfilmentRouterService` → Identity Provider / Manual Desk (`OPS`) → `RefundGuardService` → `accounting_entries` (`FIN`) → Slip Delivery | Failed verification retries, unrecovered provider cost, support backlog |
| **Telecom, Cable & Electricity** | Customer Portal → `telecom_plans`/`cable_packages`/`electricity_discos` → Provider Fulfilment → `telecom_orders` (`provider_cost` vs `selling_price`) → `FIN` / `SALES` | Silent negative margin if retail falls below wholesale |
| **NECO/NCEE & Printing** | Customer Portal → File/Excel Validation → Wallet Debit → Manual Desk Queue (`OPS`) → Completion Approval → Notifications | Stuck queues, delayed exam registrations |
| **Academy (HTDA LMS)** | Public Academy → Online Application → Admissions Review → Tuition Payment → Enrollment → Student Hub / QR ID → Instructor LMS (`ACAD`) → Verify Student | Conversion drop when courses lack published tuition |
| **Developer API (Phase 5A)** | Dev Portal → Public API Gateway (`customer_api_access_enabled`) → `hacos_developer_api_pricing` (`blocked_loss`) → Webhooks → MR CRIS Monitoring (`DEV`) | API errors or loss resale if safeguards bypassed |
| **Knowledge & Customer Care** | `docs/HOCOS_KNOWLEDGE/` → `hacos_knowledge_documents` / `chunks` → Chief of Staff + Department AI + HAMBAK Support (`customer_approved` only) | Outdated answers, missing customer guidance |

## 2. Prioritized Defect & Improvement Register
| ID | Severity | Finding | Evidence | Impact | Status | Recommended Action |
|---|---|---|---|---|---|---|
| Q-01 | **High** | No funded live text AI model provider active | `hacos_ai_providers`: only `RUNWARE` (`unhealthy`); 0 healthy text models | Blocks generative narrative synthesis, vision, and complex planning | **BLOCKED** | Fund/add one approved text provider (Gemini, OpenAI, or Anthropic — adapters already exist) |
| Q-02 | **High** | 7 active Ulamadata data plans sell below wholesale cost | `hacos_developer_api_pricing`: `loss_protected = 7` (`PLAN_UD_181`, `221`, `222`, `245`, `34`, `7`, `8`) | Margin loss on retail sales | **MITIGATED** | Blocked in Dev API; CEO to decide manual retail price adjustment |
| Q-03 | **Medium** | 8 of 12 Academy courses have `price = NULL` | `academy_courses` (`htda_05`–`htda_12`) | Admissions friction; chatbot cannot quote tuition | **OPEN** | Admin/CEO sets official tuition prices in Academy Management |
| Q-04 | **Medium** | `admin_ops_transactions.actual_provider_cost` reads `0.00` on historical rows | Live accounting audit | Skewed historical Ops cost reporting | **OPEN** | Finance AI / team reconciles historical Ops actuals (preserve append-only history) |
| Q-05 | **Medium** | Pending `2sureverify` `ipe_clearance` row shows `chg: ₦300` vs `pcost: ₦1,200` | `modification_requests` audit | Potential single-order loss discrepancy | **OPEN** | Finance & Ops verify manually before fulfilment/settlement |
| Q-06 | **Medium** | Phase Y `Scale & Multi-Tenant` page missing from Admin sidebar | `SuperAdminDashboard.tsx` lacked `hacos_scale_multi_tenant` | Feature unreachable from left nav | **FIXED** | Wired cleanly into sidebar, tab types, permissions & workspace switch |
| Q-07 | **Medium** | Public chatbot had only 1 `customer_approved` KB doc and AI/assistant wording | `hacos_knowledge_summary` (`customer_approved_pub = 1`); `SupportChatWidget.tsx` | Weak business-wide answers & exposed internal branding | **FIXED** | Expanded to 5 published public docs, live retail lookups & pure HAMBAK Support UX |
| Q-08 | **Medium** | 13 active departments have 0 formal human heads / HR records | `hacos_departments` & `hacos_human_employees` | Accountability defaults to CEO | **OPEN** | Link real leadership records in HR register |
| Q-09 | **Low** | `MR CRIS` `job_title` typo (`DEVELOVER`) | `hacos_ai_employees` | Cosmetic inaccuracy | **FIXED** | Updated cleanly to `Software Developer (AI Advisor)` |
| Q-10 | **Low** | Flutterwave base URL mismatch (`/v4` vs `/v3`) & VTpass sandbox-only | `providers` vs `hacos_outbound_providers` | Unverified production readiness for inactive/sandbox gateways | **OPEN** | Standardize URL and configure live key only when CEO activates |
