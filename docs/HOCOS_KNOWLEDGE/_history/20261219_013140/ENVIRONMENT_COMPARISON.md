# Environment Comparison Matrix

> **Last Audited:** `2026-12-18T22:50:34Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

| Dimension | Production (`public_html`) | Staging (`staging.hambaktech.com.ng`) | Test (`test.hambaktech.com.ng`) | HambakAI (`hambakai_app`) | Local / AI Studio |
|---|---|---|---|---|---|
| URL / Host | `https://hambaktech.com.ng` | `staging.hambaktech.com.ng` | `test.hambaktech.com.ng` | Non-webroot app dir | `localhost:3000` |
| Runtime | LiteSpeed + PHP 8.3 | LiteSpeed + PHP 8.3 | Next.js export + PHP | Node/Express + React | Node/Express + Vite |
| Database | `qfqzpeqx_hambak` | Check `.env.staging` (`hambaktech_staging/.env`=`qfqzpeqx_staging`) | Unknown `[NEEDS-VERIFICATION]` | `hambakai-db.json` | Mock/local |
| `.env` Perms | **`0666` (FIX!)** | `0600` (in `hambaktech_staging`) | Unknown | **`0644` (FIX!)** | `.env.example` |
| Private Storage | `hambak_private_storage/` | `hambak_private_storage_staging/` | Unknown | N/A | N/A |
| Safe to Modify? | **CEO Approval Required** | Verify DB first | Legacy — avoid | Separate app | Yes |
