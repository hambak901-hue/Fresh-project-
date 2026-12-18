# 13 — Deployment, Backup & Recovery

> **Last Audited:** `2026-12-18T22:50:05Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Standard Production Deployment Procedure `[LIVE-VERIFIED]`
1. **Verify target environment:** Production webroot is `/home/qfqzpeqx/public_html/` (`https://hambaktech.com.ng`, DB `qfqzpeqx_hambak`). Never mix with `staging.hambaktech.com.ng`, `test.hambaktech.com.ng`, or `hambakai_app`.
2. **Pre-deploy backup:** Copy every target PHP file (from **both** `backend/` and `api/`) and `index.html` into `/home/qfqzpeqx/backups_<task>_<YYYYMMDD>/`.
3. **Local build & type check:** Run `npx tsc --noEmit` and `npm run build` (`dist/`).
4. **Upload PHP to BOTH mirrors:** Upload changed PHP files to `/home/qfqzpeqx/public_html/backend/...` **AND** `/home/qfqzpeqx/public_html/api/...`.
5. **Upload frontend safely:** Upload new `dist/assets/*` chunks **first**, then `manifest.webmanifest`, `offline.html`, `sw.js`, and **`index.html` last**.
6. **Syntax check & OPcache reset:** Validate PHP with `token_get_all($src, TOKEN_PARSE)` and call `opcache_reset()`.
7. **Post-deploy verification:** Verify live HTML bundle hash, API HTTP status codes, and zero unintended side effects. Delete all temporary scripts immediately (SFTP deletion requires `-Q '*rm /path'`).

## Existing Backups on Live Host `[LIVE-VERIFIED]`
- **Timestamped Backup Directories in `/home/qfqzpeqx/`:** **56** directories (incl. `backups_pin_401_fix_20261218`, `backups_2sv_categories_20261218`, `backups_personalization_tgd_20261218`, `backups_nin_bvn_audit_20261217`).

| Archive File in `/home/qfqzpeqx/` | Size | Modified |
|---|---:|---|
| `.cache.zip` | 2524.8 MB | 2026-12-18 09:40 |
| `backup_pre_phase11_20261115_151848.sql` | 20.0 MB | 2026-11-15 15:18 |
| `backup_pre_remediation_20261107_203839.sql` | 18.7 MB | 2026-11-07 20:38 |
| `backup_public_html_backend_pre_remediation_20261107_203906.zip` | 5.9 MB | 2026-11-07 20:39 |
| `pre_phaseaa_prod_backup_20261216.zip` | 119.1 MB | 2026-12-16 21:22 |
| `pre_phaseab_prod_backup_20261217.zip` | 120.1 MB | 2026-12-17 00:48 |

> **Storage Note:** `.cache.zip` is **2.52 GB**. Confirm with CEO whether it can be deleted or moved off-server.

## Rollback Procedure
1. Restore backed-up PHP files from `/home/qfqzpeqx/backups_<task>_<YYYYMMDD>/` into **both** `backend/` and `api/`.
2. Restore `index.html` (old hashed asset bundles remain in `assets/` for rapid rollback!).
3. Call `opcache_reset()`.
4. Re-verify live endpoints immediately.
