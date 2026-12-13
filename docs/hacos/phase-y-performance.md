# HACOS Phase Y — Scale Performance, Benchmarks & Hosting Ceiling

**Document Status:** Measured Locally & on Live Staging HTTPS (`2026-12-13`)

---

## 1. Implemented Performance Optimizations

1. **Paginated Overview Queries:** `GET /api/v1/hacos/platform/overview` enforces bounded `page` / `limit` (`1..100`, default `25`) across `hacos_tenants`, `hacos_countries`, `hacos_tenant_country_pricing`, `hacos_mobile_devices`, and `hacos_integration_contracts`.
2. **Short-TTL In-Process Read Cache:** `15s` cache keyed by `(active_tenant_id, privilege_tier, page, limit)` with immediate invalidation on tenant, membership, country, pricing, contract, or mobile device writes (`cache_hit` exposed in response).
3. **Lightweight SQL Indexing:** Composite/lookup indexes defined on tenant, user, country, pricing code, and device UUID columns in `2026_12_hacos_phase_y_scale_multitenant_upgrade.sql`.

---

## 2. Real Measured Concurrent Benchmarks (No Extrapolated Metrics)

### 2.1 Local Express TypeScript Benchmark (`scripts/tests/hacos_phase_y_multitenant.test.ts`)
- **Workload:** `200` concurrent `GET /api/v1/hacos/platform/overview` requests at concurrency `25`
- **Success Rate:** `200 / 200` (`0` errors)
- **Latency:** `p50 = 26.063 ms`, `p95 = 160.676 ms`, `p99 = 197.916 ms`
- **Throughput:** `621.1 req/s`
- **Cache Behavior:** Verified `cache_hit: false` on cold populate read followed immediately by `cache_hit: true` on warm read.

### 2.2 Live Staging HTTPS Benchmark (`https://staging.hambaktech.com.ng`, PHP `8.3.37` + MySQL `8.0`)
- **Workload:** `40` concurrent `GET /api/v1/hacos/platform/overview` requests at concurrency `8` over public TLS
- **Success Rate:** `40 / 40` (`0` errors, total elapsed `13.845s`)
- **Latency:** `p50 = 2484.68 ms`, `p95 = 3456.81 ms`, `p99 = 4180.38 ms`
- **Throughput:** `2.89 req/s`
- **PHP-FPM Caching Reality:** In shared-hosting PHP-FPM without Redis or APCu shared cross-worker cache, static in-process PHP arrays (`HacosScaleMultiTenantService::$cache`) live only within a single PHP request (`cache_hit` remained `false` across separate HTTP worker invocations on Staging).

---

## 3. Honest cPanel Shared-Hosting Ceiling & Upgrade Triggers

| Dimension | Current cPanel Shared-Hosting Envelope | Recommended Scale Trigger & Target |
|---|---|---|
| **Cross-Request Cache** | No shared Redis/APCu across PHP-FPM processes | Enable APCu / managed Redis once concurrent overview/catalog RPS exceeds `5–10 RPS` or `p95 > 1.5s`. |
| **Concurrency & Worker Pool** | Shared Apache/LiteSpeed PHP-FPM entry-process cap | Migrate backend API to dedicated VPS / container runtime (`PHP-FPM` tuned or Node/Go gateway + Redis) when sustained concurrency `> 25`. |
| **Background Queue Execution** | `cron_worker=false` and `task_orchestration=false` (CLI cron + `flock` only for accounting) | Move to dedicated queue workers (`Stage 2`) only after CEO unlocks automation gates. |
| **Database Scaling** | Single MySQL `8.0` instance (`InnoDB`) | Partition `hacos_audit_events` / add read replica if table growth exceeds `5M+` rows or DB CPU stays `> 70%`. |
