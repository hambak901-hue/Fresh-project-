# 21 — Complete Platform Dashboard, Menu, Submenu & Portal Index

> **Status Authority:** Production-verified audit (`2026-12-19`) | **Scope:** Internal / Executive (`internal_staff`) | **Security:** Zero secrets, zero API keys, zero customer PII.

## Lifecycle Legend
- **Verified Live:** Implemented, deployed, and reachable in production.
- **Implemented & Wired:** Component and backend exist and are wired into navigation.
- **Gated / Coming Soon:** Intentionally restricted or awaiting admin/CEO rollout.
- **Blocked:** Depends on external funding, live API key, or CEO approval.

## A. Administrator Console (Core Operations)
| Menu Item | Route Tab | Purpose & Key Actions | Backend / Primary Tables | Status |
|---|---|---|---|---|
| Admin Overview | `overview` | KPI cards, system health summary, quick navigation | `AdminController`, `users`, `transactions` | Verified Live |
| Customer Management | `customers` | Search, inspect, suspend/activate customer accounts | `AdminController`, `users`, `audit_logs` | Verified Live |
| Wallet & Paystack | `wallet` / `manual_funding` | Manual funding queue, wallet adjustments, Paystack verification | `WalletController`, `transactions`, `manual_funding_requests` | Verified Live |
| Paystack Virtual Accounts / DVA | `paystack_dva` | Dedicated virtual account provisioning & reconciliation | `WalletController`, `dva_accounts` | Verified Live |
| Support Centre | `support` | Ticket queue, replies, internal notes, escalations | `SupportController`, `support_tickets`, `support_replies` | Verified Live |
| Reports & Analytics | `reports` | Operational volume, success rates, CSV/PDF exports | `AdminController`, `transactions`, `verification_records` | Verified Live |
| HAMBAK Manual Desk (12 Sub-Views) | `hm_*` | Overview, Application Queue, Assigned, Unassigned, Document Review, Customer Info Requests, Result Verification, Completion Approval, Completed, Rejected/Cancelled, Application History, Staff Workload | `HambakManualController`, `modification_requests`, `enrolment_orders` | Verified Live |
| NECO / NCEE Fulfilment | `neco_fulfilment` | Individual & school bulk registration fulfilment, photocard workbench | `NecoNceeController`, `neco_registration_batches` | Verified Live |

## B. Business Management & Accounting
| Menu Item | Key Function | Primary Tables / Service | Status |
|---|---|---|---|
| Financial Overview | Revenue, direct costs, expenses, net profit snapshot | `AccountingController`, `accounting_entries` | Verified Live |
| Website Accounting | Automated online order revenue & cost capture | `AccountingService`, `transactions` | Verified Live |
| Wallet Liabilities | Active customer wallet float obligations | `users.wallet_balance`, `wallet_ledger` | Verified Live |
| Income & Expenses | Operating income/expense entry & categories | `accounting_entries` | Verified Live |
| Physical Counter Sales / POS | Walk-in counter sales recording | `AccountingController` | Verified Live |
| Inventory & Purchases | Consumables & stock purchase tracking | `AccountingController` | Verified Live |
| Cash/POS/Bank Reconciliation | Settlement matching against ledger records | `AccountingReconciliationService` | Verified Live |
| Accounting Ledger | Immutable append-only journal ledger | `accounting_entries` | Verified Live |
| Business Analytics | Margin trends, top services, channel performance | `AccountingBiService` | Verified Live |
| Daily Email Report | Automated daily executive financial digest | `AdminOpsDailyReportService` | Verified Live |
| Accounting Configuration | Fiscal rules, accounts, tax/fee toggles | `AccountingController` | Verified Live |

## C. Commercial & Services
| Menu Item | Route Tab | Key Actions & Findings | Status |
|---|---|---|---|
| Core Services & Pricing | `services` | 42+ catalogue services, retail selling prices & routing | Verified Live |
| NECO/NCEE Catalogue & Pricing | `neco_catalog` | Exam products, deadlines & batch fee schedules | Verified Live |
| Manual & Provider Cost Management | `manual_cost_management` | Wholesale cost vs retail price, `failed_charge`, `LOSS ALERT`, verification status & source | Verified Live |
| Printing & Document Services | `printing` | 6 categories, print quotes, order fulfilment & uploads | Verified Live |
| NIN & BVN Modifications | `modifications_admin` | Correction workflows, bank types (`modification_bvn_types`) | Verified Live |
| Enrolment Centre | `enrolments_admin` | Enrolment appointments & fulfilment tracking | Verified Live |
| Clearance & Additional Services | `additional_admin` | IPE clearance, validation, personalization, NPC | Verified Live |
| NIN & BVN Operations | `nin_bvn_ops` | Ops wallet & direct identity operations | Verified Live |
| Digital Utilities (Cable & Disco) | `digital_services` | 182 data plans (7 loss-protected in Dev API), 108 cable plans (2 inactive awaiting price), 12 discos | Verified Live |
| Hardware Store | `store_admin` | Admin catalog active; customer storefront marked Coming Soon | Gated / Coming Soon |
| Digital Training Academy | `academy_admin` | 12 enrolling courses (**4 priced, 8 awaiting tuition price**), cohorts, labs, faculty, tuition & certs | Verified Live |
| Referral & Rewards Centre | `referrals_admin` | Campaigns, referral rules, reward ledger | Verified Live |
| Cash Withdrawal Desk | `withdrawals_admin` | Referral withdrawal review & payout approval | Verified Live |

## D. Communication & Delivery
- **Broadcasts & Announcements** (`notifications_admin`): Platform banners, targeted announcements, push alerts.
- **SMTP Server Settings** (`smtp`): Authenticated mail transport (`mail.hambaktech.com.ng`, SSL/465; secrets hidden).
- **Email Templates (12)** (`email_templates`): Transactional & notification HTML templates.
- **SMS Gateway & Templates** (`sms`): SMS delivery templates and provider controls.

## E. Content & User Experience
- **Global Settings (25 Sections)** (`global_settings`): Platform identity, policies, limits, toggles.
- **Website Management / CMS** (`website`): Public landing, services, FAQs, announcements, policy content.
- **Dashboard Management** (`modules`): Role-based dashboard configuration (`role_dashboard_configs`).
- **Public Pages (15+ views):** Home, About, Services, Rates Calculator, How It Works, Academy, Announcements, FAQ, Contact, Terms, Privacy, Refund Policy, Verify Student (`#verify-student/:id`), Register/Login.

## F. Governance & Security
- **Footprints & Telemetry** (`footprints`): Live request/action telemetry & security events.
- **KYC & PIN Policies** (`kyc_admin`): Automated provider selection (single active provider, no automatic fallback), KYC rules, PIN policy.
- **PIN, MFA & Session Security** (`security_admin`): MFA controls, inactivity expiry, lockout policies.
- **Staff & Permissions** (`staff`): RBAC roles, console accounts, granular permissions.
- **Audit Logs** (`audit`): Immutable administrative & customer security audit log.

## G. HACOS Executive Operating System (All 24 Modules)
1. HACOS Overview (`hacos_overview`, Phase E) — Verified Live
2. CEO Command Centre (`hacos_command_centre`, Phase I) — Verified Live
3. Tasks & Projects (`hacos_tasks_projects`, Phase J) — Verified Live
4. Dept Workflows & Templates (`hacos_department_workflows`, Phase K) — Verified Live
5. Business Integrations (`hacos_business_integrations`, Phase L) — Verified Live
6. Customer Service AI (`hacos_customer_service`, Phase M) — Verified Live
7. Finance & Reconciliation (`hacos_finance_recon`, Phase N) — Verified Live
8. Reporting & Automation (`hacos_reports_automation`, Phase T) — Verified Live
9. Security & Compliance (`hacos_security_compliance`, Phase U) — Verified Live
10. Perf & Resilience (`hacos_performance_resilience`, Phase V) — Verified Live
11. Production Operations (`hacos_operations_ops`, Phase X) — Verified Live
12. **Scale & Multi-Tenant (`hacos_scale_multi_tenant`, Phase Y)** — **FIXED & WIRED** into Admin sidebar + tab switch
13. Organization & Staff (`hacos_organization`, Phase E) — Verified Live
14. Identity & Access (`hacos_identity`) — Verified Live
15. AI Employees (`hacos_ai_employees`, Phase E) — Verified Live (`MR CRIS` active)
16. AI Providers & Models (`hacos_ai_providers`, Phase E) — **Blocked** (`RUNWARE` unfunded; no funded text provider)
17. AI Tool Registry (`hacos_ai_tools`) — Verified Live (6 active safe tools, 2 hard-blocked)
18. Governance Approvals (`hacos_approvals`, Phase E) — Verified Live
19. AI Budgets & Usage (`hacos_budgets`, Phase E) — Verified Live
20. Knowledge Repository (`hacos_knowledge`, Phase H) — Verified Live
21. Commercial AI & Billing (`hacos_commercial`, Phase F/G) — **Gated OFF** by CEO safety flags
22. Developer Workforce (`hacos_developer`, Phase G/O/5A) — Verified Live
23. HACOS Settings & Flags (`hacos_settings`) — Verified Live
24. HACOS Audit Ledger (`hacos_audit`) — Verified Live

## H. All User Portals (`role_dashboard_configs`)
1. **Customer Portal (`customer`)**: Overview, NIN & Identity, NECO NCEE, Telecom & VTU, Printing, My Wallet, Referrals, Store (Coming Soon), Digital Services, Developer Portal & API Docs, Academy, Reports (Coming Soon), Transactions, Orders, Notifications, Messages, Identity & KYC, Profile, Security & PIN, Help & Support Desk + HAMBAK Support floating widget.
2. **Student Portal (`student`)**: Same shell with `My Academy & ID Card` focus, enrollment prerequisites, lessons, assessments, QR ID & certificates.
3. **Agent / Reseller Portal (`agent`)**: High-volume customer/agent portal configuration.
4. **Instructor Portal / Academy LMS (`instructor`)**: Faculty Overview, Courses & Lessons, Classes & Timetable, Attendance Register, Practical Lab Sessions, Assessments & Grading, Announcements & Faculty, plus standard account menus.
5. **Support Agent Console (`support`)**: Scoped Support Centre, customer lookup, ticket triage & escalations.
6. **Operations Staff Console (`staff`)**: Scoped Manual Desk fulfilment queues & document checks.
7. **Operations Manager Console (`manager`)**: Manual Desk oversight, workload assignment, approval escalation.
8. **Admin / Super Admin Console (`admin`)**: Full console access subject to RBAC permissions.
9. **Developer Portal (`developer_portal`)**: Interactive OpenAPI 3.1 reference, webhooks, incidents & integration docs (CEO-gated live billing/access).

## Hidden / Direct-Route Views
- `#identity` — Dedicated Identity Verification Desk route (auth required).
- `#verify-student/:id` — Public QR/certificate verification page.
- `#reset-password` / `?verify_email=1` / `?academy_activate=` — Email action flows.
- Admin Preview Mode banner — Live/Draft preview across any of the 8 `role_dashboard_configs`.
