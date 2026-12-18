# 06 — cPanel & Hosting Infrastructure

> **Last Audited:** `2026-12-18T22:50:05Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Server & Runtime Environment `[LIVE-VERIFIED]`
| Property | Value |
|---|---|
| Web Server | `LiteSpeed` |
| Operating System | `Linux` |
| PHP Version / SAPI | **`8.3.38`** / `litespeed` |
| OPcache | `Enabled` (reset after every PHP deploy!) |
| Memory Limit / Max Exec | `256M` / `30s` |
| Upload / Post Max Size | `32M` / `32M` |
| Server Timezone | `UTC` |
| HTTPS Active | `True` |
| `open_basedir` | `none` |
| Loaded Extensions | `70` total — key: `pdo`, `pdo_mysql`, `mysqli`, `curl`, `openssl`, `mbstring`, `json`, `zip`, `gd`, `imagick`, `intl`, `fileinfo`, `bcmath`, `xml`, `dom`, `sodium`, `iconv`, `exif`, `ftp`, `sockets` |
| Disk Free / Total | **550.2 GB free / 2699.55 GB total** |

### Disabled PHP Functions (`disable_functions`) `[LIVE-VERIFIED]`
```text
show_source, system, shell_exec, passthru, exec, phpinfo, mail, mysql_list_dbs, ini_alter, dl, symlink, link, chgrp, leak, popen, ap, php_uname, pcntl_exec, getmypid, getmyuid, posix_getpwuid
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
DirectoryIndex index.html index.php
Options -Indexes +FollowSymLinks
<IfModule mod_mime.c>
AddType application/vnd.android.package-archive .apk
AddType application/manifest+json .webmanifest
</IfModule>
<IfModule mod_rewrite.c>
RewriteEngine On
RewriteBase /
<IfModule mod_headers.c>
Header always set X-Content-Type-Options "nosniff"
Header always set X-Frame-Options "SAMEORIGIN"
Header always set X-XSS-Protection "1; mode=block"
Header always set Referrer-Policy "strict-origin-when-cross-origin"
Header always set Strict-Transport-Security "max-age=15768000; includeSubDomains" env=HTTPS
<FilesMatch "\.(html|htm)$">
Header set Cache-Control "no-cache, no-store, must-revalidate"
Header set Pragma "no-cache"
Header set Expires 0
</FilesMatch>
<FilesMatch "^(sw\.js|registerSW\.js|manifest\.webmanifest|app-version\.json)$">
Header set Cache-Control "no-cache, no-store, must-revalidate"
Header set Pragma "no-cache"
Header set Expires 0
</FilesMatch>
```

### `hambak_private_storage/.htaccess`
```apache
Options -Indexes
<IfModule mod_authz_core.c>
Require all denied
</IfModule>
<IfModule !mod_authz_core.c>
Order allow,deny
Deny from all
</IfModule>
```

## Cron Scripts & Background Processing
- **Discovered Scripts in `backend/cron/`** `[CODE-VERIFIED]` `[LIVE-VERIFIED]`: `admin_ops_daily_report.php`, `daily_accounting_report.php`, `hacos_worker.php`, `periodic_accounting_reports.php`, `poll_pending_identity_orders.php`
- **cPanel Crontab (`/var/spool/cron/qfqzpeqx`):** `[NEEDS-VERIFICATION]` — Not readable from web PHP (`spool_readable: false`). Verify exact schedule frequencies in **cPanel → Cron Jobs** (expected: `poll_pending_identity_orders.php` every 2–5 min, `hacos_worker.php` every 1–5 min, daily/periodic accounting & admin ops reports).

## DNS, SSL & cPanel Account Metadata
- Main host SSL/HTTPS verified active (`https://hambaktech.com.ng`, HTTP 200).
- `.cpanel/userdata/qfqzpeqx/` was not populated/readable from web PHP `[NEEDS-VERIFICATION]` — confirm addon domains, DNS A/MX/TXT (SPF/DKIM/DMARC), and AutoSSL renewals directly in cPanel UI.
- **Email SMTP host verified in `/home/qfqzpeqx/.env`:** `mail.hambaktech.com.ng` port `465` (SSL/TLS).
