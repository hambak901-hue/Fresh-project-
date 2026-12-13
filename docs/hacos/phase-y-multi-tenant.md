# HACOS Phase Y — Multi-Tenant Isolation & Security Model

**Document Status:** Staging-Verified (`2026-12-13`)  
**Core Guards:** `HacosScaleMultiTenantService::resolveTenantContext()`, `HacosPermissionService::resolveActorContext()`

---

## 1. Default Primary Tenant Guarantee

HambakTech Nigeria is seeded idempotently as `tnt_hambaktech` (`tenant_code = 'HAMBAK_NG'`, `primary_country_code = 'NG'`, `default_currency = 'NGN'`, `isolation_mode = 'strict_row_scoped'`, `status = 'active'`). Primary tenant suspension/deactivation is blocked server-side (`422 DEFAULT_TENANT_LOCKED`).

---

## 2. Fail-Closed Tenant Isolation & Anti-Spoofing

Every tenant-scoped read or write passes through `resolveTenantContext()`:

1. **Candidate Resolution:** Evaluates explicit parameter (`$requestedTenantId`), `X-Tenant-Id` header, and `?tenant_id` query parameter.
2. **Header Spoofing Defense:** If both an `X-Tenant-Id` header and an explicit requested/query tenant differ, non-platform-SuperAdmin requests are rejected immediately with `403 HACOS_TENANT_SCOPE_DENIED` and logged to `hacos_audit_events` (`HACOS_TENANT_SPOOF_BLOCKED`).
3. **Explicit Membership Binding:** Active records in `hacos_tenant_memberships` restrict non-platform operators solely to assigned tenants. Attempting cross-tenant read, write, pricing mutation, or mobile device registration/revocation returns `403 HACOS_TENANT_SCOPE_DENIED` and appends `HACOS_TENANT_ISOLATION_VIOLATION_BLOCK`.
4. **No-Membership Default:** Non-platform actors lacking explicit multi-tenant memberships remain locked to `tnt_hambaktech` and are denied non-default tenants (`403 HACOS_TENANT_SCOPE_DENIED`).
5. **Audited Platform Access:** Only the Primary SuperAdmin CEO with `hacos.platform.tenants.manage` can access or provision external tenants, and every cross-tenant action generates `HACOS_PLATFORM_TENANT_ACCESS` in the SHA-256 hash-chained ledger.

---

## 3. Feature Override Lock Down

Tenant `feature_overrides_json` accepts white-label and tier settings, but server-side enforcement unconditionally clamps `task_orchestration`, `cron_worker`, `customer_api_access_enabled`, and `live_wallet_billing_enabled` to `false` on save.
