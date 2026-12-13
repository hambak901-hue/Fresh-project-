# HAMBAKTECH — Coding, Security & Schema Standards

---

## 1. TypeScript & React SPA Standards (`src/`)

- **Strict TypeScript:** Compile cleanly under `npx tsc --noEmit` with top-level imports and standard enums/union types (`src/types/hacos/index.ts`).
- **Tailwind CSS Only:** Use `@import "tailwindcss";` utility classes exclusively; avoid inline `style={{}}` attributes, `window.alert()`, `window.open()`, or `dangerouslySetInnerHTML`.
- **RBAC Mirroring (Defense in Depth):** Client permission checks (`src/lib/hacos/permissions.ts`) strictly mirror server permissions for navigation UX, never as a substitute for server enforcement. Client pages consume server `capabilities` booleans where returned.

---

## 2. PHP 8.3 Backend Standards (`backend/`)

- **Zero Composer Runtime Dependencies:** Pure PHP `8.3` with `declare(strict_types=1);` and PSR-4 autoloader (`backend/core/autoload.php`).
- **Prepared SQL & Transactions:** All PDO queries use bound parameters (`Database::fetchAll`, `fetchOne`, `execute`). Money, approval, sequence, and hash-chain operations execute inside `$db->withTransaction(...)` using `SELECT ... FOR UPDATE`.
- **Safe Error & Input Handling:** Optional payload keys coerce safely without PHP 8.3 undefined-array warnings. Passwords and secrets bypass HTML-stripping sanitizers via `RAW_CREDENTIAL_KEYS`, are hashed (`PASSWORD_BCRYPT`) or encrypted via HKDF+AES-256-GCM (`HambakTech\Core\Encryption`), and are redacted (`AdminAuditService::redactDetails()`) before persistence.
- **Fail-Closed Auth & Isolation:** Check `Auth::requireAuth()`, `Auth::isPasswordResetRequired()`, `HacosPermissionService::resolveActorContext()`, `assertDepartmentScope()`, `assertCountryScope()`, and `HacosScaleMultiTenantService::resolveTenantContext()` on every scoped endpoint.

---

## 3. MySQL 8.0 Migration Standards (`backend/database/migrations/`)

- **Zero `ADD/DROP COLUMN IF EXISTS` Syntax:** MySQL `8.0.42` rejects MariaDB `IF EXISTS` DDL clauses on `ALTER TABLE` / `DROP INDEX`. Always guard incremental columns and indexes with `INFORMATION_SCHEMA.COLUMNS` / `INFORMATION_SCHEMA.STATISTICS` + `PREPARE` / `EXECUTE`.
- **Paired Upgrade & Rollback Scripts:** Every upgrade script pairs with a reversible rollback script plus an idempotent method inside `backend/core/SchemaSync.php` registered in `SchemaSync::sync()`.
- **No Secret Leakage:** Never store API keys, DB passwords, cPanel tokens, or SMTP passwords in source files, SQL seeds, migrations, or markdown documentation.
