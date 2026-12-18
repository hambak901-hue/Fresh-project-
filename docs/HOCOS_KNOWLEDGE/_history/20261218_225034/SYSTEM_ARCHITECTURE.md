# System Architecture Diagrams

> **Last Audited:** `2026-12-18T22:50:05Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## High-Level Ecosystem Architecture

```mermaid
flowchart TB
  C[Customer / Staff / CEO<br/>Web PWA & Android Wrapper] -->|HTTPS| LS[LiteSpeed Web Server<br/>hambaktech.com.ng]
  LS -->|Static SPA| FE[React + Vite + PWA<br/>public_html/index.html & assets/]
  LS -->|/api/*| BE[PHP 8.3 API Router<br/>backend/ & api/ mirror]
  BE --> AUTH[Auth / JWT / MFA / PIN<br/>422 on invalid PIN]
  BE --> CORE[Core Services<br/>Wallet, Orders, Accounting, KYC, LMS, NECO]
  BE --> ROUTER[FulfilmentRouterService]
  BE --> HOCOS[HOCOS AI Operating System<br/>261 endpoints · 122 tables · 13 depts]
  BE --> DB[(MySQL 8.0.42<br/>qfqzpeqx_hambak · 355 tables/views)]
  BE --> PRIV[Private Storage<br/>hambak_private_storage/]
  ROUTER --> P1[2SureVerify]
  ROUTER --> P2[TheGreenDome]
  ROUTER --> P3[Veripine]
  ROUTER --> P4[UlamaData]
  ROUTER --> P5[VTpass]
  ROUTER --> P6[HAMBAK Manual Desk]
  CORE --> PAY[Paystack Live / Flutterwave Inactive]
  CORE --> MAIL[SMTP mail.hambaktech.com.ng:465]
  HOCOS --> AI[AI Provider Gateway<br/>Runware / Gemini / Anthropic / OpenAI]
  HOCOS --> GOV[CEO Approval Gate<br/>18 Hard-Blocked Actions]
```

## Transactional Request Lifecycle

```mermaid
sequenceDiagram
  actor U as Customer
  participant UI as React SPA (api.ts)
  participant API as PHP Controller
  participant PIN as PinSecurityService
  participant W as WalletService (MySQL)
  participant PR as External Provider
  U->>UI: Submit service order + PIN
  UI->>API: POST + Bearer JWT + X-Idempotency-Key
  API->>PIN: Verify Transaction PIN
  alt Wrong PIN
    PIN-->>UI: HTTP 422 INVALID_PIN (NO logout!)
  else Valid PIN
    API->>W: BEGIN + SELECT ... FOR UPDATE + Debit
    API->>PR: Dispatch request via Adapter
    alt Provider Success
      PR-->>API: Result / Slip / Reference
      API-->>UI: 200 Success + Receipt/Email
    else Confirmed Failure
      API->>W: RefundGuardService atomic refund
      API-->>UI: Friendly error (refunded)
    end
  end
```
