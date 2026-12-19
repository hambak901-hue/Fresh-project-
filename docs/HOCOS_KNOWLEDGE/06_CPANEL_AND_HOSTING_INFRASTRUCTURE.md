# 06 — cPanel & Hosting Infrastructure

> **Last Audited:** `2026-12-19T01:32:07Z` | **Environment:** `workspace+ac3-pending-deploy` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Server & Runtime Environment `[LIVE-VERIFIED]`
| Property | Value |
|---|---|
| Web Server | `LiteSpeed` |
| Operating System | `Linux` |
| PHP Version / SAPI | **`unknown`** / `litespeed` |
| OPcache | `Disabled` (reset after every PHP deploy!) |
| Memory Limit / Max Exec | `?` / `?s` |
| Upload / Post Max Size | `?` / `?` |
| Server Timezone | `UTC` |
| HTTPS Active | `True` |
| `open_basedir` | `none` |
| Loaded Extensions | `?` total — key:  |
| Disk Free / Total | **? GB free / ? GB total** |

### Disabled PHP Functions (`disable_functions`) `[LIVE-VERIFIED]`
```text
not collected
```
> **Operational Impact:** `mail()`, `exec()`, `shell_exec()`, `system()`, `passthru()`, `popen()`, `proc_open`, and `php_uname()` are disabled. Therefore:
> - **Email MUST use authenticated SMTP** (`MailService.php` + `SmtpTransport.php`), never PHP `mail()`.
> - **Deploy/diagnostic scripts MUST NOT call `php_uname()` or `exec()`**.

## Storage & Private Document Directories `[LIVE-VERIFIED]`
- `/home/qfqzpeqx/hambak_private_storage/` — Outside webroot; contains `academy_lms/`, `neco_uploads/`, `results/`, `uploads/`, `.tmp/`, protected by `index.php` and `.htaccess` (`Require all denied`).
- `/home/qfqzpeqx/hambak_private_storage_staging/` — Staging private storage (`academy_lms/`, `index.php`, `Require all denied`).
- `/home/qfqzpeqx/public_html/` — Main webroot (`backend/`, `api/`, `assets/`, `downloads/`, `images/`, `index.html`, `sw.js`, `.well-known/`).

### `public_html/.htaccess` Key Rules (Preview)
```apache
# Not available
```

### `hambak_private_storage/.htaccess`
```apache
# Not available
```

## Cron Scripts & Background Processing
- **Discovered Scripts in `backend/cron/`** `[CODE-VERIFIED]` `[LIVE-VERIFIED]`: `backend/cron/admin_ops_daily_report.php`, `backend/cron/daily_accounting_report.php`, `backend/cron/hacos_worker.php`, `backend/cron/periodic_accounting_reports.php`, `backend/cron/poll_pending_identity_orders.php`
- **cPanel Crontab (`/var/spool/cron/qfqzpeqx`):** `[NEEDS-VERIFICATION]` — Not readable from web PHP (`spool_readable: false`). Verify exact schedule frequencies in **cPanel → Cron Jobs** (expected: `poll_pending_identity_orders.php` every 2–5 min, `hacos_worker.php` every 1–5 min, daily/periodic accounting & admin ops reports).

## DNS, SSL & cPanel Account Metadata
- Main host SSL/HTTPS verified active (`https://hambaktech.com.ng`, HTTP 200).
- `.cpanel/userdata/qfqzpeqx/` was not populated/readable from web PHP `[NEEDS-VERIFICATION]` — confirm addon domains, DNS A/MX/TXT (SPF/DKIM/DMARC), and AutoSSL renewals directly in cPanel UI.
- **Email SMTP host verified in `/home/qfqzpeqx/.env`:** `mail.hambaktech.com.ng` port `465` (SSL/TLS).
