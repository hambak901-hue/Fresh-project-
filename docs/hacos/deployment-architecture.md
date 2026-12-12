# Area S — Hosting-Compatible Deployment & Execution Architecture (`docs/hacos/deployment-architecture.md`)

**Status:** Phases C–G, Commercial Pricing & Developer Workforce Active and API/Schema Verified on Staging (`https://staging.hambaktech.com.ng`, PHP `8.3.37`, MySQL `8.0.42`, DB `qfqzpeqx_staging` — 272 tables / 44 `hacos_*` tables, migration symmetry verified on `qfqzpeqx_stg_rb`). Runware v1 TLS/auth & Email OTP IMAP inbox delivery verified live on Staging; paid Runware image inference (`Insufficient credits < 0.2` on `my.runware.ai/wallet`), Termii SMS (`TERMII_API_KEY` absent), and live headless browser checks remain `BLOCKED`; Production (`hambaktech.com.ng` / `qfqzpeqx_hambak`) untouched; Phase H NOT started.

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
