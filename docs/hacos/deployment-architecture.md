# Area S — Hosting-Compatible Deployment & Execution Architecture (`docs/hacos/deployment-architecture.md`)

**Status:** Phases C–Y Deployed & Verified on Staging (`https://staging.hambaktech.com.ng`, PHP `8.3.37`, `173/173` parse-clean, MySQL `8.0.42`, DB `qfqzpeqx_staging` — **120** `hacos_*` tables; disposable rollback DB `qfqzpeqx_stg_rb` passed T–X and Y). Real concurrent benchmark measured on Staging HTTPS (`40 reqs @ c=8 -> 40/40, p50=2484.68ms, p95=3456.81ms, rps=2.89`, confirming cPanel PHP-FPM lacks cross-worker Redis/APCu shared memory cache -> see `phase-y-performance.md` for Stage 2 upgrade triggers). All 6 safety locks remain closed; Production (`hambaktech.com.ng` / `qfqzpeqx_hambak`) untouched.

---

## 1. Verified cPanel Hosting Constraints (No Unverified Assumptions)

- **Verified Environment:** cPanel shared hosting running Apache/LiteSpeed + PHP `8.3.37` (FastCGI/PHP-FPM) + MySQL `8.0.42`, with native cPanel Cron Jobs (`backend/cron/daily_accounting_report.php` and `periodic_accounting_reports.php` already verified).
- **Important Constraint:** Standard shared cPanel hosting enforces HTTP request execution timeouts, PHP memory limits, single-node `sys_get_temp_dir()` `flock` rate-limiting (`RateLimitMiddleware`), and **does NOT guarantee persistent daemonized background workers** (like `systemd`, `supervisor`, or long-lived Node/Horizon queue loops).
- **Architecture Rule:** HACOS is designed natively for cPanel first (Stage 1), while cleanly supporting an optional isolated external worker runtime (Stage 2) **without breaking or splitting the core PHP + MySQL application**.

---

## 2. Deployment & Execution Architecture Diagram (Deliverable 11)

```mermaid
flowchart TB
    Dev["Git Repository (main = prod, staging = staging)\nLocal Build: Vite 8 + tsc --noEmit"]

    subgraph Staging["Staging Environment (staging.hambaktech.com.ng)"]
        StgWeb["Static SPA + PWA (staging root)"]
        StgApi["PHP 8.3 API (staging/api) + .env.staging"]
        StgDB[("MySQL qfqzpeqx_staging")]
        StgCron["Staging Cron Worker (1-min step + flock)"]
    end

    subgraph Prod["Production Environment (hambaktech.com.ng) — Tier 4 CEO Gated"]
        ProdWeb["Static SPA + PWA (public_html/)"]
        ProdApi["PHP 8.3 API (public_html/api) + Outside-Webroot .env"]
        ProdDB[("MySQL qfqzpeqx_hambak")]
        ProdCron["Stage 1: cPanel PHP CLI Cron Worker (flock singleton, 45s cap)"]
    end

    subgraph Stage2["Stage 2 Optional Scale-Out (If Throughput Demands)"]
        ExtRun["Isolated External Worker Container/VPS\n(No Direct DB Exposure Over Public Net)"]
    end

    Dev -->|"1. Automated Tests + Staging Push"| Staging
    Staging -->|"2. QA Sign-off + Backup + Tier 4 CEO Approval"| Prod
    ProdCron -->|"Reads hacos_jobs & Dispatches"| ProdDB
    ExtRun -.->|"Signed HTTPS + HMAC + Nonce Callback\n/api/v1/hacos/worker/*"| ProdApi
```

---

## 3. Two-Stage Background Job & Worker Strategy

### 3.1 Stage 1 — cPanel Native PHP CLI Cron Worker (Zero Extra Infra)
- **Trigger:** Standard cPanel Cron running every 1 minute:
  `* * * * * /usr/local/bin/php /home/qfqzpeqx/.../api/cron/hacos_worker.php`
- **Concurrency & Timeout Safety:**
  - Acquires non-blocking exclusive `flock(LOCK_EX | LOCK_NB)` on a lock file outside webroot so overlapping 1-minute cron ticks exit cleanly instead of piling up processes.
  - Processes a bounded micro-batch (`max_wall_seconds = 45`, `max_jobs = 10`) of `hacos_jobs` (`ai_task_run`, `knowledge_embed_batch`, `notification_retry`, `audit_chain_verify`, `scheduled_report`).
  - Long multi-step AI tasks execute **1 step or checkpoint per job slice** if approaching time limits, re-queuing continuation state safely in `hacos_jobs`.
- **Interactive HTTP Boundary:** Interactive console requests (`POST /api/v1/hacos/tasks/:id/run`) enqueue into `hacos_jobs` (< 50ms) and return `202 Accepted` + `run_id`, avoiding PHP-FPM HTTP gateway timeouts (`504`).

### 3.2 Stage 2 — Optional Isolated External Worker (Scale-Out Ready)
- **When Needed:** Only when AI job volume, large PDF OCR/chunking, or sub-second queue latency outgrows 1-minute cPanel cron slices.
- **How It Integrates Safely:** Runs as a lightweight stateless worker service calling signed internal endpoints (`/api/v1/hacos/worker/claim`, `/api/v1/hacos/worker/complete`) over HTTPS with HMAC-SHA256 signature, replay nonce, and IP allowlist—keeping MySQL firewalled and business policy inside PHP.

---

## 4. Staging-First Pipeline, Secrets & Rollback Protocol

1. **Environments & Isolation:** Staging (`staging.hambaktech.com.ng`, `.env.staging`, `qfqzpeqx_staging`) mirrors production `.htaccess` and PHP `8.3` runtime cleanly; staging never shares production `.env` or `qfqzpeqx_hambak`.
2. **Pre-Deployment Gate (Mandatory for Production):**
   - `npx tsc --noEmit` (`0` errors) + `vite build` clean.
   - Staging regression suite + security `403` probe suite passed (`0` `error_log` fatals).
   - Off-webroot backup snapshot of production webroot + `qfqzpeqx_hambak` verified.
   - Tier 4 CEO approval token granted.
3. **Rollback Plan:**
   - **Code Rollback:** Re-deploy previous release artifact / pre-deploy webroot archive in < 3 minutes.
   - **Schema Rollback:** Every additive `2026_XX_hacos_*_upgrade.sql` pairs with a verified idempotent `*_rollback.sql` script (dropping only empty/rollback-safe tables or restoring snapshot without corrupting core HambakTech tables).
   - **Runtime Kill Switch:** `system_settings.hacos_master_enabled = false` immediately halts all AI execution and background workers while leaving core HambakTech Telecom/Identity/Wallet/NECO/Academy operations 100% online.
4. **Phase O Change Request Promotion Gate:** All repository mutations require a tracked `hacos_dev_change_requests` item with rollback plan, zero failing mandatory tests (`hacos_dev_test_runs`), separate human Code & Security Review approvals (`hacos_dev_change_reviews`), staging validation, and Tier 4 CEO approval SHA-256 verification before `released` state.
5. **Phase P Outbound Provider Safety Posture:** Seeded outbound providers start strictly in `environment_assignment = 'sandbox'` and `availability_status = 'paused'` with `credentials_encrypted = NULL`. Promoting a provider to `production` requires Tier 4 CEO approval, and operational ceiling raises above NGN `250,000` / `25,000 req/day` require Tier 3 approval.

---

## 5. Phase AA Hardened SFTP Deploy, Rollback Runbook & Caching Capacity Notes

- **Canonical Deploy Script (`scripts/deploy_to_cpanel.mjs`):**
  - Staging deploy: `node scripts/deploy_to_cpanel.mjs --target=staging` (requires `CPANEL_SFTP_HOST`, `CPANEL_SFTP_USER`, `CPANEL_SFTP_PASS`; defaults to port `1624`). Uses an ephemeral `0600` `--netrc-file` with sequential `curl -K` batches (`50` files per batch) to respect cPanel SSH channel limits and keep secrets out of `ps` arguments.
  - Production guard: `--target=production` hard-aborts unless BOTH `--confirm-production` AND `CONFIRM_PRODUCTION_DEPLOY=YES` are explicitly set.
  - Rollback: Every deploy stores a snapshot & manifest in gitignored `.deploy_backups/<backup_id>/` and restores via `node scripts/deploy_to_cpanel.mjs --target=staging --rollback=<backup_id>`.
- **Cron Worker Isolation (`backend/cron/hacos_worker.php`):**
  - Direct public HTTP requests to `/api/cron/*` are denied (`403`) by `backend/.htaccess`; production/staging schedules run via cPanel CLI (`php api/cron/hacos_worker.php`) with non-blocking `flock()` and exit cleanly with `lock_active: true` whenever `cron_worker = false`.
- **Schema-Sync Caching & Measured cPanel Capacity (`2026-12-16`):**
  - `HacosFoundationService::ensureInitialized()` caches `hacos_schema_sync_version` (`2026_12_phase_aa_v1`) in `system_settings` (with APCu fast-path when enabled), cutting repeated `INFORMATION_SCHEMA` scans on warm requests:
    - `/api/v1/hacos/overview`: `1.685s` avg -> `0.502s` avg (**3.36x faster**, `0.262s` warm).
    - `/api/v1/hacos/projects/overview`: `0.856s` avg -> `0.387s` avg (**2.21x faster**).
    - `/api/v1/hacos/command-centre/overview`: `0.862s` avg -> `0.463s` avg (**1.86x faster**).
- **Independent Acceptance Verification Note (`2026-12-16`):**
  - `scripts/deploy_to_cpanel.mjs` has been hardened in this workspace (SFTP port `1624`, ephemeral `0600` `--netrc-file`, `curl -K` batches of `50`, explicit `--target`, dual production guard, `.deploy_backups/` snapshot & `--rollback`). Legacy `deploy_ftp.py` now exits non-zero and refuses plain FTP / default-production uploads.
  - **Pre-deploy warning:** Do **not** deploy local `backend/` over Staging until Phase AA PHP/SQL files currently on Staging (`hacos_worker.php`, `HacosNotificationService.php`, upgraded `HacosTaskProjectService.php`, `HacosFoundationService.php`, `HacosCustomerServiceIntelligenceService.php`, `SchemaSync.php`, Phase AA migrations) are pulled back into the local repository.
  - **Worker hardening before enabling `cron_worker`:** Remove `$_GET['token']` fallback and replace the wildcard `superadmin`/`ceo` context (`permissions: ['*']`) in `hacos_worker.php` with a least-privilege scoped service context.
