# HAMBAKTECH — Recovery Source Inventory

**Audit Date:** 2026-12-10  
**Workspace Root:** `/app/applet`

## 1. Accessible Recovery Sources Inspected

| Source Category | Location | Verified Scope & Contents |
|---|---|---|
| **Synchronized Application Source Tree** | `/app/applet/src/` | 183 TypeScript/TSX modules covering public portal, customer portal, admin/superadmin console, HACOS C/D/E pages, NECO NCEE, Accounting BI, Printing, Academy LMS, Paystack DVA, and PWA service worker. |
| **PHP 8.x cPanel Backend & SQL Migrations** | `/app/applet/backend/` | 124 PHP files (`26` controllers, `53`+ services including `Services/Hacos/*`, `core/*`, `middleware/*`, `config/*`, `cron/*`), `schema.sql`, `seed.sql`, and **70** SQL migration scripts in `backend/database/migrations/`. |
| **Express Preview Runtime** | `/app/applet/server.ts`, `/app/applet/server/` | 22 TypeScript files (`12` routers, `5` services, `3` adapters, `credentials.ts`, `database.ts`) powering Vite/Node local preview. |
| **Operational & Test Scripts** | `/app/applet/scripts/`, `/app/applet/*.py` | 14 script/test assets (`run_phase9_tests.ts`, `tests/hacos_phase_e.test.ts`, cPanel sync/audit helpers, `deploy_ftp.py`, `test_live_system.py`, `test_production_enhancements.py`). |
| **Android Capacitor Project & Public Assets** | `/app/applet/android-app/`, `/app/applet/public/`, `/app/applet/images/slips/` | Android Gradle/Kotlin project (`14` files), PWA icons, release APKs in `public/downloads/`, and 4 SVG verification slip templates. |
| **Architecture & Audit Documentation** | `/app/applet/*.md`, `/app/applet/docs/` | 53 root Markdown phase/audit reports (`PRESERVATION_REGISTER.md`, `COMPLETE_PROJECT_AUDIT.md`, `MISSING_FEATURES.md`, `PHP_BACKEND_REPORT.md`, etc.), 20 HACOS design specs (`docs/hacos/`), Accounting docs (`docs/projects/accounting/`), NECO NCEE docs (`docs/projects/neco-ncee-registration/`), and prior recovery docs (`docs/recovery/`). |
| **Build & Ignore Configuration** | `/app/applet/package.json`, `bun.lock`, `vite.config.ts`, `tsconfig.json`, `.htaccess`, `.env.example`, `.gitignore` | Project dependency manifest (`bun.lock`), build rules, Apache/LiteSpeed `.htaccess`, environment template, and ignore policy. |

## 2. Unavailable Sources Confirmed Absent After Container Restart

| Unavailable Source | Reason / Evidence | Impact & Mitigation |
|---|---|---|
| **`.git/` Directory & Historical Commit `fba780f`** | Container restarts drop non-synchronized `.git` metadata (`git status` returned `not a git repository`). Commit `fba780f` and pre-import Git object history are inaccessible here. | Mitigated by auditing all 40 modules directly against preserved architecture docs and initializing a clean local `main` baseline after backup and sanitization. |
| **Previous Off-Repo Archive `/tmp/hambak_pre_recovery_backup_20261209.tar.gz`** | Ephemeral `/tmp` storage does not persist across container restarts. | Created a fresh pre-Git archive in `/tmp` prior to initializing the new local Git repository; prior 2026-12-09 `/tmp` archive reference is marked historical. |
| **Local `.env` File & External Secrets** | Intentionally excluded by `.gitignore` and absent in fresh container environment (`env` contains no GitHub, SSH, cPanel, or DB secrets). | `.env.example` updated (`TERMII_API_KEY=` added); no secrets fabricated or stored in tracked files. |
| **GitHub Remote (`origin`), `~/.gitconfig`, `~/.ssh`** | Not configured inside execution container. | Local commit staged safely with empty remote (`git remote -v`); push remains gated on owner providing remote URL and authorization. |
| **External cPanel Production & Staging Backups / AI Studio Snapshots** | Host filesystem inside `/app/applet` contains no external cPanel tarballs or prior IDE checkpoint stores. Live `hambaktech.com.ng` and `staging.hambaktech.com.ng` were untouched. | Documented honestly without fabricating inaccessible backups. |
| **`package-lock.json`, Root `README.md`, `assets/`** | Repository uses `bun.lock` instead of `package-lock.json`; root `README.md` never replaced `docs/hacos/README.md`; `assets/` is gitignored. | Preserved `bun.lock` and `docs/hacos/README.md`. |
