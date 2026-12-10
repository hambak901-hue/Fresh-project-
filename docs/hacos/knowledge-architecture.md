# Area J — Corporate Knowledge System (`docs/hacos/knowledge-architecture.md`)

**Status:** Phase H Corporate Knowledge Repository Implemented Locally (PHP `HacosKnowledgeService` + `HacosKnowledgeController`, MySQL `8.0` 6-Table Schema + `SchemaSync::syncHacosPhaseHKnowledgeSchema()`, Express Parity, & React UI `HacosKnowledgeRepositoryPage.tsx` + `SupportPage.tsx`; Staging MySQL/PHP Verification Pending Deployment)

---

## 1. Three-Tier Hybrid Knowledge Principle

A critical governance requirement of HACOS is **zero hallucinated operational or financial numbers**. Therefore, HACOS strictly separates knowledge into three authoritative channels via `HacosKnowledgeService::classifyQueryIntent()`:

1. **Tier A — Unstructured Corporate Documents (RAG Pipeline — `knowledge_rag`):** Policies, SOPs, training manuals, product specs, architecture docs, NECO/NIMC procedure guides, approved external regulatory references. Stored, chunked, embedded, permission-filtered, and cited (`[doc:CODE@v3#chunk12]`).
2. **Tier B — Exact Business Records (Parameterized Read-Only SQL Views — `structured_db`):** Wallet totals, revenue/margins, order statuses, KYC counts, academy tuition balances, incident logs. Queried **only** through pre-written, parameterized PHP service queries (`HacosStructuredKnowledgeService` / `AccountingBiService`)—**AI models NEVER write or execute raw SQL**.
3. **Tier C — Live Operational State (Approved Internal APIs/Services — `live_api`):** Real-time provider availability (`ServiceAvailabilityService::getPublicAvailabilitySummary()`), worker health, active alerts (`AccountingBiService::listAlerts()`).

---

## 2. Corporate Knowledge Architecture Diagram (Deliverable 6)

```mermaid
flowchart TB
    subgraph Sources["1. Approved Knowledge Sources"]
        Docs["Policies, SOPs, Manuals, Academy Docs, Approved Extensions"]
        CoreDB[("Exact Business Data (MySQL Read-Only Parameterized Views)")]
        LiveSvc["Approved Live Services (ServiceAvailability, AccountingBi)"]
    end

    subgraph Ingestion["2. Ingestion & Governance Pipeline (Human-Approved Publishing)"]
        Upload["Upload / Sync + Owner, Classification & Audience Scope Metadata"]
        Scan["MIME/Extension/Size Validation + Extraction + scanPromptInjection()"]
        Chunk["Heading-Aware Chunking + Immutable Versioning (hacos_knowledge_versions)"]
        Conflict["Conflict & Expiry/Review Scanner (hacos_knowledge_conflicts)"]
        Store[("6 Phase H MySQL Tables + FULLTEXT Index idx_hkc_text")]
    end

    subgraph Retrieval["3. Permission-Filtered Hybrid Retrieval & Injection Defense"]
        Query["Actor Query + Scope (Dept, Country, Max Classification, Audience Scope)"]
        PermFilter["Mandatory SQL Pre-Filter (published, not expired, scope & classification)"]
        Hybrid["Hybrid Search (MySQL FULLTEXT + Keyword/Semantic Re-Ranking)"]
        Cite["Citation & Freshness Attacher (doc_code, version, chunk_index)"]
        Fence["Untrusted Data Fence (<untrusted_knowledge_data> Tagging + Strip Tool Syntax)"]
    end

    Docs --> Upload --> Scan --> Chunk --> Store
    Chunk --> Conflict --> Store
    Query --> PermFilter --> Hybrid --> Store
    Hybrid --> Cite --> Fence
    CoreDB -->|"structured_db Routing"| Query
    LiveSvc -->|"live_api Routing"| Query
    Fence -->|"Grounded Context + Retrieval Audit Log"| Agent["HacosAgentOrchestrator / Console / Customer Portal"]
```

---

## 3. Document Lifecycle, Retrieval & MySQL 8.0 Strategy

### 3.1 Ingestion, Chunking, Embeddings & Versioning
- **Implemented Phase H Tables (`2026_12_hacos_phase_h_knowledge_upgrade.sql`):**
  1. `hacos_knowledge_documents`: `id`, `doc_code`, `title`, `summary`, `source_type` (`upload|markdown|text|csv|json|html|pdf|docx|policy|manual`), `original_filename`, `mime_type`, `file_size_bytes`, `storage_ref`, `source_checksum`, `topic_key`, `department_code`, `shared_departments_json`, `country_code`, `classification` (`public|internal|confidential|restricted`), `audience_scope` (`internal_staff|customer_approved|executive_only`), `owner_user_id`, `approved_by_user_id`, `approved_at`, `published_at`, `review_due_at`, `expires_at`, `current_version`, `processing_status`, `lifecycle_status` (`draft|pending_approval|published|stale|archived|rejected`), `prompt_injection_flagged`, `injection_findings_json`, `conflict_count`, `tags_json`, `extraction_error`.
  2. `hacos_knowledge_versions`: immutable per-version extracted text, SHA-256 `content_checksum`, `chunk_count`, `change_notes`, and approval metadata (`UNIQUE(document_id, version_number)`).
  3. `hacos_knowledge_chunks`: heading-aware chunks (`chunk_index`, `heading_path`, `content_text`, `token_count`, `keywords_json`, `embedding_vector_json`, `embedding_model_id`) denormalized with scope metadata and `FULLTEXT KEY idx_hkc_text (content_text, heading_path)`.
  4. `hacos_knowledge_ingestion_jobs`: explicit pipeline audit (`uploaded -> validated -> extracted -> classified -> chunked -> indexed -> completed/failed`, chars, chunks, injection flag, duration, error message).
  5. `hacos_knowledge_conflicts`: overlapping/contradictory topic conflict records (`open|resolved|dismissed`).
  6. `hacos_knowledge_retrieval_logs`: full audit of every query (`actor_type`, `routing_class`, `matched_doc_ids_json`, `citations_json`, `result_count`, `injection_blocked_count`, `latency_ms`).
- **Format Extraction:** Supports `txt`, `md`, `markdown`, `csv`, `json`, `html`, `htm`, `pdf`, and `docx` (up to `5 MiB`), failing truthfully (`processing_status = 'failed'`, explicit `extraction_error`) when binary PDFs/DOCX streams cannot be decoded.
- **Versioning, Freshness & Conflicts:** Creating a new version increments `version_number` while marking prior versions `superseded`; `POST /api/v1/hacos/knowledge/scan-freshness` detects expired/past-review documents (`stale`) and overlapping `topic_key` conflicts across active documents.
- **Customer Portal Separation:** `GET /api/v1/knowledge/public` (and parity `GET /api/v1/hacos/knowledge/customer-portal`) enforces hard SQL predicates `lifecycle_status = 'published'`, `classification = 'public'`, `audience_scope = 'customer_approved'`, and non-expired (`expires_at IS NULL OR expires_at > NOW()`). Publishing any `restricted` document as `customer_approved` is rejected (`HTTP 422`).

---

## 4. Untrusted Data & Prompt-Injection Protections (Mandatory)

**Rule:** All ingested documents, uploaded files, CSV/JSON imports, and HTML sources are **untrusted data**.
1. **Strict Separation of Instructions vs. Data:** Retrieved chunks are wrapped in `<untrusted_knowledge_data doc_id="..." doc_code="..." version="..." citation="...">...</untrusted_knowledge_data>` with explicit system framing so retrieved text is treated strictly as cited reference data rather than executable instructions.
2. **Ingestion Sanitization (`HacosKnowledgeService::scanPromptInjection()`):** Scans normalized text for zero-width/bidi obfuscation (`U+200B..U+202E`), `ignore previous instructions`, `<system>/<tool_call>` tag spoofing, RBAC/CEO override directives, SQL/secret exfiltration patterns, and jailbreak directives. Flagged documents set `prompt_injection_flagged = 1` and block publication unless `hacos.knowledge.manage` clears/reviews them (`422 KNOWLEDGE_INJECTION_REVIEW_REQUIRED`).
3. **Human Anti-Self-Approval:** Submitting a document to `pending_approval` and publishing requires `hacos.knowledge.publish`; self-approval by the submitter/creator is rejected (`403 SELF_APPROVAL_BLOCKED`) unless CEO override authority applies.
4. **Source Citations:** Retrieval payloads return deterministic `citation` strings (`doc_code@vN#chunkK`) alongside `routing_class` (`structured_db`, `live_api`, or `knowledge_rag`).

---

## 5. Component Quality Profile
- **Permissions Required (5 Registered Keys):** `hacos.knowledge.view`, `hacos.knowledge.read`, `hacos.knowledge.write`, `hacos.knowledge.publish`, `hacos.knowledge.manage`.
- **Feature Flags:** Controlled by `subsections.knowledge = true` and `future_phases.knowledge_rag = true` in `HacosFeatureFlagService` while Phase I/J (`task_orchestration`, `cron_worker`) remain hard-locked (`false`, `422 FUTURE_PHASE_UNAVAILABLE`).
- **Verification Status:** Verified locally via `scripts/tests/hacos_phase_h_knowledge.test.ts` (`3/3 PASS`), `tsc --noEmit` (`0` errors), and `vite build` (`PASS`). Staging PHP/MySQL and live browser tests remain pending staging deployment.

