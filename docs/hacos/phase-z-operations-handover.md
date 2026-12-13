# HACOS Phase Z — Operations, Security & Incident Handover Manual

**Primary Scope:** Staging (`https://staging.hambaktech.com.ng`) Ready; Production (`https://hambaktech.com.ng`) Held Behind CEO Gate

---

## 1. Routine Operational Checks

1. **Health & Subsystem Availability:** Poll `GET /api/health` (`200`) and inspect HACOS Overview / Operations (`GET /api/v1/hacos/operations/overview`) for open incidents, open executive alerts, and circuit breaker states.
2. **Tamper-Evident Audit Chain Verification:** Run `GET /api/v1/hacos/audit` (or `HacosFoundationService::verifyAuditChain($db, 500)`). Any `mismatch_count > 0` requires immediate SEV-1 incident opening and credential rotation review.
3. **Six Safety Locks Audit:** Confirm in Settings (`HacosSettingsPage.tsx`) and Commercial Authorization (`global_commercial_gate` / `commercial_api_gate`) that:
   - `task_orchestration = false`
   - `cron_worker = false`
   - `customer_api_access_enabled = false`
   - `live_wallet_billing_enabled = false`
   - `runware_standalone_api_blocked = true`
   - `runware_written_permission_verified = false`

---

## 2. Incident & Emergency Procedures

- **Emergency Module Halt (Kill Switch):** CEO toggles `hacos_master_enabled = false` (or an individual subsection toggle) in **Governance Settings -> Feature Flags**. Core customer VTU, Identity, Wallet, NECO, and Academy services remain 100% live.
- **SEV-1 Incident Closure Rule (`Phase X`):** SEV-1 incidents cannot transition to `resolved` until a linked `hacos_ops_postmortems` record exists (`422`).
- **DLQ & Failed Schedules (`Phase T`):** Failed runs land in `hacos_job_dead_letters`; inspect payload/error without secret leakage and replay only after upstream root cause clearance.
- **Account Compromise / Emergency Password Reset:** Use Super Admin customer management reset (confirms action, creates audit record, notifies target, forces password change, revokes active JWT sessions via `token_version` + `user_sessions`), or execute session force-revoke in **Identity & Access**.
- **Scaling Ceiling Trigger (`Phase Y`):** Live Staging measured `40 reqs @ c=8 -> 2.89 rps, p95=3.46s` on shared cPanel PHP-FPM without APCu/Redis. Provision Redis/APCu or migrate to a dedicated container/VPS runtime before onboarding high-concurrency external tenants or enabling Mobile push/API at scale.
