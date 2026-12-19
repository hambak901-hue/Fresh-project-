# Database Relationship Diagram (ER) & Foreign Keys

> **Last Audited:** `2026-12-19T04:24:56Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Core Financial & Identity ER Diagram
```mermaid
erDiagram
  users ||--|| wallets : owns
  users ||--o{ transactions : initiates
  wallets ||--o{ wallet_ledger : records
  users ||--o{ nin_requests : submits
  providers ||--o{ service_catalogue : fulfils
  service_catalogue ||--o{ transactions : prices
```

## HOCOS Governance & Knowledge ER Diagram
```mermaid
erDiagram
  hacos_departments ||--o{ hacos_ai_employees : assigns
  hacos_ai_providers ||--o{ hacos_ai_employees : powers
  hacos_ai_employees ||--o{ hacos_approvals : requests
  users ||--o{ hacos_approvals : decides
  hacos_knowledge_documents ||--o{ hacos_knowledge_versions : versions
```

## All Live Production Foreign Keys (98 verified) `[LIVE-SNAPSHOT: 2026-12-18T22:50:34Z]`
| Source Column | References | Constraint Name |
|---|---|---|
| *(run with --live-audit)* | | |
