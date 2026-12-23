# CEO Action Checklist — Activation & Open Decisions

Never paste API keys, passwords, or secrets in chat. Use the secure admin screens or cPanel environment settings below.

## 1. Connect OpenAI Project `HAMBAK-HOCOS-PRODUCTION`
1. In **OpenAI Platform**, confirm billing credits (note: a **$100 monthly budget is a spending cap, not free credit**) and set both:
   - Soft usage alert (e.g. 50% and 80%)
   - Hard monthly spend limit / prepaid balance cap
2. In **Admin > HOCOS > AI Providers**, click **Edit** on your OpenAI provider (or register one with `vendor_type = openai_compatible` and `base_url = https://api.openai.com/v1`):
   - Paste your project API key into the write-only **API Key** field (encrypted at rest with HKDF + AEAD). Alternatively set `OPENAI_API_KEY` on the server.
3. Click **Health Test** to confirm connectivity and model count.
4. Click **Sync Models** to import live models from `GET /v1/models`. Confirm pricing/capabilities on the specific models you approve before routing AI staff to them.

## 2. Configure Automated Cron Worker
1. Add a strong random secret `CRON_SECRET` (or `HACOS_CRON_SECRET`) to your server environment (`api/.env` and `backend/.env`).
2. Configure **one** cPanel cron job calling `backend/cron/hacos_worker.php` on your desired cadence (do not create duplicate schedules).
3. Refresh the **Command Centre** to confirm `CRON_SECRET: Configured`.

## 3. Open P0 Policy Decisions (Tracked in Command Centre > Audit Issues & Governance)
- **Slip-template price overwrite** (`AUD-2026-A04`): Approve fix so templates stop overwriting selling prices.
- **Loss-making `HAMBAK_MANUAL` / UlamaData prices** (`AUD-2026-A05`): Confirm target selling prices or margin floors.
- **UlamaData float top-up** (`AUD-2026-A02`): Approve operational top-up / alert threshold.
- **`airtime_swap_configs` phone numbers** (`AUD-2026-A11`): Confirm active receiving phone numbers.
- **`.deploy_backups.zip` in webroot** (`AUD-2026-B06`): Approve moving backup archive outside `public_html`.
- **Human staff onboarding** (`AUD-2026-D02`): Assign human department owners (keeping non-login AI employees separated; no `supervisor` role).
- **6 mismatched wallets & finance discrepancies** (`AUD-2026-B01`, `AUD-2026-B02`): Review reconciliation evidence before approving any accounting adjustment (never auto-adjusted).
