# HACOS Phase Y — Platform Scale & Multi-Tenant Architecture

**Document Status:** Staging-Verified (`2026-12-13`)  
**Primary Runtime:** PHP `8.3.37` (`HambakTech\Services\Hacos\HacosScaleMultiTenantService`, `HacosScaleMultiTenantController`) + Express TypeScript Parity (`server/services/hacosScaleMultiTenantService.ts`)  
**Scope:** Multi-Tenant SaaS Readiness, Multi-Country Configuration, Multi-Currency Transparency, Scale Performance & Mobile API v1 Preparation

---

## 1. Six-Level Enterprise Hierarchy

Phase Y formalizes the platform hierarchy across both backend engines and UI navigation without mutating legacy single-tenant `users`, `wallets`, or `transactions` tables:

```text
Platform (HambakTech Core Platform — SuperAdmin / CEO Governance)
  └── Tenant / Organization (`hacos_tenants`, default: `tnt_hambaktech` — HambakTech Nigeria)
        └── Country (`hacos_countries`, default: `NG` / `NGN` / `Africa/Lagos`)
              └── Business Unit (e.g., `digital_services`, `identity_services`, `academy`)
                    └── Department (`hacos_departments` + `hacos_tenant_memberships.department_code`)
                          └── Human & AI Employees (`hacos_user_department_scopes`, `hacos_ai_employees`)
```

---

## 2. Additive Schema & Migrations

- **Upgrade Migration:** `backend/database/migrations/2026_12_hacos_phase_y_scale_multitenant_upgrade.sql`
- **Rollback Migration:** `backend/database/migrations/2026_12_hacos_phase_y_scale_multitenant_rollback.sql`
- **Idempotent Sync:** `SchemaSync::syncHacosPhaseYScaleMultitenantSchema()` invoked via `HacosFoundationService::ensureInitialized()`.

| Table | Purpose | Key Isolation / Audit Keys |
|---|---|---|
| `hacos_tenants` | Tenant organizations, isolation mode, branding, feature/usage overrides | `id`, `tenant_code`, `isolation_mode`, `status` |
| `hacos_tenant_memberships` | Active user-to-tenant role, country, and department bindings | `UNIQUE(tenant_id, user_id)`, `membership_role`, `is_platform_override` |
| `hacos_countries` | DB-driven country, currency, IANA timezone, locale, tax, and compliance configs | `UNIQUE(country_code)`, `regulatory_approved` (CEO-only) |
| `hacos_tenant_country_pricing` | Versioned service pricing keeping upstream cost currency distinct from customer tariff | `(tenant_id, country_code, service_code, pricing_version)` |
| `hacos_mobile_devices` | Mobile v1 device registrations bound to tenant, user, masked push token, and `token_version` | `(tenant_id, user_id, device_uuid)`, `push_token_masked` |
| `hacos_integration_contracts` | Reusable business-unit/service-category provider adapter contracts | `contract_code`, `tenant_id`, `adapter_class`, `rate_limit_rpm` |

---

## 3. REST Surface & Frontend Workspace

- **Admin & Platform Endpoints (`/api/v1/hacos/platform/*`):**
  - `GET /api/v1/hacos/platform/overview` (paginated, tenant-isolated, 15s cache-aware)
  - `POST|PUT /api/v1/hacos/platform/tenants`, `POST /api/v1/hacos/platform/memberships`
  - `POST|PUT /api/v1/hacos/platform/countries`, `POST /api/v1/hacos/platform/pricing`
  - `POST|PUT /api/v1/hacos/platform/contracts`, `POST /api/v1/hacos/platform/mobile-devices/:id/revoke`
- **Mobile v1 Endpoints (`/api/v1/mobile/v1/*`):**
  - `GET /api/v1/mobile/v1/bootstrap`
  - `POST /api/v1/mobile/v1/devices/register`
  - `POST /api/v1/mobile/v1/devices/:id/revoke`
- **Frontend UI:** `src/pages/admin/hacos/HacosScaleMultiTenantPage.tsx` mounted under HACOS subsection `'scale_multitenancy'`.

---

## 4. Mandatory 6 Safety Locks Preserved

Phase Y never relaxes commercial, billing, autonomous execution, or provider licensing gates:
1. `task_orchestration = false`
2. `cron_worker = false`
3. `customer_api_access_enabled = false`
4. `live_wallet_billing_enabled = false`
5. `runware_standalone_api_blocked = true`
6. `runware_written_permission_verified = false`
