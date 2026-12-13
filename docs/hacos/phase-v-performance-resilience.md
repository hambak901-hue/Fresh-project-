# HACOS Phase V — Performance, Reliability & Resilience

## Overview
Phase V hardens HACOS governance, audit ledger queries, approval queues, automation schedules, and AI provider execution against transient failures, traffic spikes, and shared-hosting resource ceilings.

## Database Additions (Additive & Reversible)
- `2026_12_hacos_phase_v_performance_resilience_upgrade.sql`
  - `hacos_resilience_drills`: records circuit-breaker, backpressure load-shedding, graceful degradation, and queue recovery drills (`DRILL-*`).
  - `hacos_performance_benchmarks`: records measured p50/p95/p99 latency, throughput (`throughput_rps`), concurrency, shed counts, and memory usage (`BENCH-*`).
  - 4 guarded composite indexes (via `INFORMATION_SCHEMA.STATISTICS` + `PREPARE/EXECUTE`) on existing HACOS hot tables:
    - `idx_hae_country_status_time` on `hacos_audit_events (country_code, result_status, created_at_utc)`
    - `idx_hap_status_tier_created` on `hacos_approvals (status, tier, created_at)`
    - `idx_har_dept_status_created` on `hacos_automation_runs (department_code, status, created_at)`
    - `idx_hse_dept_status_created` on `hacos_security_events (department_code, status, created_at)`
- `2026_12_hacos_phase_v_performance_resilience_rollback.sql`
  - Idempotently drops the 4 composite indexes via `INFORMATION_SCHEMA.STATISTICS` + `PREPARE/EXECUTE` and drops `hacos_performance_benchmarks` and `hacos_resilience_drills`.

## Runtime Resilience Architecture
- **Circuit Breakers (`closed` → `open` → `half_open` → `closed`)**: Tracks consecutive upstream failures against configurable `failure_threshold` and `cooldown_seconds`. Open circuits fail fast (`503 CIRCUIT_BREAKER_OPEN`) without exhausting PHP-FPM / Node event-loop slots.
- **Bounded Concurrency & Backpressure Shedding**: Enforces `max_concurrent_jobs` and `backpressure_queue_limit` (`503 BACKPRESSURE_LOAD_SHED`).
- **Graceful Degradation Modes**:
  - `normal`: Full read/write governance operation.
  - `shed_non_critical`: Preserves Tier 3/4 approvals, financial ledgers, and core customer flows while shedding optional background/non-critical workloads (`503 GRACEFUL_DEGRADATION_SHED`).
  - `read_only_fallback`: Serves cached/read-only governance views during upstream saturation.

## cPanel Shared-Hosting vs Dedicated Worker Guidance
- **Why `cron_worker` Remains `false`**: Standard cPanel shared hosting enforces strict concurrent entry-process limits (`EP`), PHP max execution time (`max_execution_time`), and memory caps (`memory_limit`), and does not support persistent long-running daemon workers cleanly.
- Keeping `task_orchestration = false` and `cron_worker = false` prevents runaway background PHP loops from saturating shared cPanel entry processes or exhausting MySQL `max_user_connections`.
- **Safe Operational Pattern on cPanel**: Run bounded request-level resilience guards (`max_concurrent_jobs <= 12` by default) and manual/explicitly triggered scheduled runs until moved to a dedicated VPS/worker tier with process supervision (`systemd`/Supervisor).

## RBAC & API Endpoints
- Feature flag: `performance_resilience` (under `hacos_feature_flags.subsections`).
- Permissions: `hacos.resilience.view`, `hacos.resilience.manage`.
- Endpoints (`/api/v1/hacos/resilience/*`):
  - `GET /overview`
  - `PUT /policies`
  - `POST /circuit-breakers/{id}/transition`
  - `POST /drills`
  - `POST /benchmarks`
