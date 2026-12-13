# Area T — Monitoring, Resilience & Disaster Recovery (`docs/hacos/monitoring-recovery.md`)

**Status:** Phase B Architecture Design Specification

---

## 1. Comprehensive Monitoring Dimensions

1. **Application Health:** Extends `/api/health` + HACOS readiness probe (`hacos_master_enabled`, MySQL connection, storage writability, `error_log` error-rate telemetry).
2. **AI Provider Health & Circuit Breakers:** Active & passive probes track latency, `429` rate-limits, and `5xx` error streaks per provider in `hacos_ai_providers.health_status` (`HEALTHY | DEGRADED | DOWN`), mirroring `ServiceAvailabilityService`.
3. **Worker & Cron Health:** `hacos_worker_heartbeats` records `(worker_id, last_started_at, last_finished_at, jobs_processed, memory_peak_mb)`. Missing heartbeats > 5 minutes trigger Tech & CoS alerts.
4. **Queue & Dead-Letter Monitoring:** Tracks `hacos_jobs` (`pending` count, oldest pending age, `processing` stale locks > 120s) and `hacos_job_dead_letters` depth.
5. **Budget & Anomaly Monitoring:** Real-time burn-rate tracking in `hacos_budgets` (80% warning → Finance/CoS; 100% hard circuit stop → Finance/CoS/CEO).

---

## 2. Monitoring, Retry & Recovery Diagram (Deliverable 12)

```mermaid
flowchart TB
    Job["Queued Job (hacos_jobs)"] --> Worker["Cron / Worker Runner (flock Lock)"]
    Worker --> HB["Update hacos_worker_heartbeats"]
    Worker --> Exec{"Execute Job Step\n(Gateway / Knowledge / Report)"}

    Exec -->|"Success"| Done["Mark Completed + Update Metrics & Audit"]
    Exec -->|"Transient Error (429 / 5xx / Timeout)"| RetryCheck{"attempts < max_attempts (3)?"}

    RetryCheck -->|"Yes"| Backoff["Exponential Backoff (+30s, +120s, +600s)\nOr Failover to Fallback Model"]
    Backoff --> Job
    RetryCheck -->|"No"| DLQ["Move to hacos_job_dead_letters\n+ Mark Task Failed/Blocked"]

    DLQ --> Alert["HacosNotificationService\n(Alert Dept Head -> CoS -> Tech)"]
    Alert --> OpsAction["Human Triage / Fix Root Cause"]
    OpsAction --> Replay["Manual Safe Replay -> Re-enqueue hacos_jobs"]

    subgraph Circuit["Automated Kill Switches & Recovery"]
        BudgetStop["Budget 100% -> Lock AI Employee"]
        ProviderCB["5x Provider Fail -> Circuit OPEN -> Fallback"]
        MasterOff["Master Switch Off -> Pause All HACOS (Core Safe)"]
    end
```

---

## 3. Failed Task Recovery, Retries & Dead-Letter Handling

- **Bounded Retry Policy:** Max `3` retries per job with exponential backoff + jitter (`30s`, `120s`, `600s`). Non-retryable failures (`403 TOOL_NOT_PERMITTED`, `BUDGET_EXCEEDED`, `INVALID_SCHEMA`) skip retries and escalate immediately.
- **Stale Lock Reclaimer:** At the start of each cron run, jobs stuck in `processing` with `locked_until < NOW()` (e.g., killed PHP process) are safely reclaimed up to max attempt count.
- **Dead-Letter Queue (`hacos_job_dead_letters`):** Preserves failed job payload snapshot, stack/error code (redacted of secrets), `request_id`, and `task_id` for admin inspection and explicit human-triggered replay after root-cause remediation.

---

## 4. Backup, RPO / RTO Objectives & Disaster Recovery

| Metric / Asset | Target Objective | Operational Mechanism |
|---|---|---|
| **Core Financial + HACOS Governance DB (`qfqzpeqx_hambak`)** | **RPO ≤ 24h (daily automated), RPO ≤ 15m (pre-change snapshots); RTO ≤ 2h** | Automated daily encrypted MySQL dumps stored strictly **outside `public_html`** (existing off-webroot backup discipline) + mandatory pre-migration snapshot before any schema/code deploy. |
| **Corporate Knowledge Documents (`PRIVATE_STORAGE_ROOT`)** | **RPO ≤ 24h; RTO ≤ 2h** | Off-webroot document vault synced to daily encrypted backup archive; chunks/embeddings in `hacos_knowledge_chunks` are deterministically rebuildable from source docs if needed. |
| **Application Code & `.htaccess`** | **RPO = 0 (Git baseline); RTO ≤ 15m** | Protected Git repository + pre-deploy tarball snapshots outside webroot. |
| **AI Provider Outage Continuity** | **RTO < 10s (automatic failover); Manual Kill-Switch < 1m** | Automatic failover to secondary model via `AiProviderGateway`, or graceful task queuing if all AI vendors are unreachable—**core HambakTech customer VTU/Identity/Wallet/NECO/Academy flows remain 100% unaffected**. |

---

## 5. Incident Response Playbook Summary
1. **Detect:** Automated alert via `ServiceAvailabilityService`, `hacos_worker_heartbeats`, `AccountingBiService`, or `hacos_audit_events` hash verifier.
2. **Contain:** Activate `hacos_master_enabled = false` or suspend affected `employee_id` / `provider_id` (takes effect within milliseconds at API/Worker pre-flight check).
3. **Investigate:** Trace `request_id` across `hacos_audit_events`, `audit_logs`, and `hacos_ai_usage_logs` (zero secrets exposed).
4. **Recover & Postmortem:** Replay `hacos_job_dead_letters` (Phase T) or restore backup after Tier 4 CEO sign-off. Under Phase X (`HacosOperationsService`), **SEV-1 incidents cannot be resolved (`422`) without a linked `hacos_ops_postmortems` record**, and Phase V (`HacosResilienceService`) persists circuit-breaker transitions (`hacos_ai_provider_circuits`), load-shedding backpressure, and real performance benchmarks (`hacos_performance_benchmarks`).
