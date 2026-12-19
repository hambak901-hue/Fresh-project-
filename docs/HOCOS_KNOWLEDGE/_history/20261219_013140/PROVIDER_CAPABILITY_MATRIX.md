# Provider Capability Matrix

> **Last Audited:** `2026-12-18T22:50:34Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

| Provider | Domain | Live Status | NIN/BVN Instant | Add'l NIN (Subtypes) | Mod/Enrol | Telecom/Bills | Payments | AI | Webhooks |
|---|---|---|---|---|---|---|---|---|---|
| `2sureverify` | Identity | **Active** | Yes | Yes (5 services) | Yes | No | No | No | Yes (HMAC) |
| `thegreendome` | Identity | **Active** | Limited | Yes (no subtypes) | Check | No | No | No | Optional |
| `veripine` | Identity | **Active** | Yes (check balance) | Limited | Partial | No | No | No | No |
| `ulamadata` | Telecom | **Active** | No | No | No | Data/Airtime/PINs | No | No | Requery flag |
| `vtpass` | Telecom/Bills | **Active** | No | No | No | Airtime/Cable/Power/Exam | No | No | Requery flag |
| `paystack` | Payments | **Active** | No | No | No | No | Checkout/DVA | No | Yes (SHA-512) |
| `flutterwave` | Payments | **Inactive** | No | No | No | No | Disabled (410) | No | Env present |
| `hambak_manual` | Internal | **Active** | No | Manual queue | Manual | No | Manual funding | No | Internal |
| `randa` | Identity | Code only | Adapter exists | No | No | No | No | No | No |
| `nimc_partner` | Identity | Code only | Skeleton | No | No | No | No | No | No |
| `termii` | SMS | Env ref only | No | No | No | SMS/OTP | No | No | No |
| `smtp` | Email | **Configured** | No | No | No | Transactional mail | No | No | No |
| `runware` | AI | Env configured | No | No | No | No | No | Image/Video | No |
| `gemini`/`openai`/`anthropic` | AI | Adapter ready | No | No | No | No | No | LLM/Text | No |
