# Area J — Corporate Knowledge System (`docs/hacos/knowledge-architecture.md`)

**Status:** Phase B Architecture Design Specification

---

## 1. Three-Tier Hybrid Knowledge Principle

A critical governance requirement of HACOS is **zero hallucinated operational or financial numbers**. Therefore, HACOS strictly separates knowledge into three authoritative channels:

1. **Tier A — Unstructured Corporate Documents (RAG Pipeline):** Policies, SOPs, training manuals, product specs, architecture docs, NECO/NIMC procedure guides, approved external regulatory references. Stored, chunked, embedded, permission-filtered, and cited (`[doc:CODE@v3#chunk12]`).
2. **Tier B — Exact Business Records (Parameterized Read-Only SQL Views):** Wallet totals, revenue/margins, order statuses, KYC counts, academy tuition balances, incident logs. Queried **only** through pre-written, parameterized PHP service queries (`HacosStructuredKnowledgeService` / `AccountingBiService`)—**AI models NEVER write or execute raw SQL**.
3. **Tier C — Live Operational State (Approved Internal APIs/Services):** Real-time provider availability (`ServiceAvailabilityService::getPublicAvailabilitySummary()`), worker health, active alerts (`AccountingBiService::listAlerts()`).

---

## 2. Corporate Knowledge Architecture Diagram (Deliverable 6)

```mermaid
flowchart TB
    subgraph Sources["1. Approved Knowledge Sources"]
        Docs["Policies, SOPs, Manuals, Academy Docs, Approved External URLs"]
        CoreDB[("Exact Business Data (MySQL Read-Only Parameterized Views)")]
        LiveSvc["Approved Live Services (ServiceAvailability, AccountingBi)"]
    end

    subgraph Ingestion["2. Ingestion & Governance Pipeline (Human-Approved Publishing)"]
        Upload["Upload / Sync + Owner & Classification Metadata"]
        Scan["Malware / MIME / Size / Sanitization Gate"]
        Chunk["Semantic Chunking (Overlap, Section Headers) + Versioning"]
        Embed["Embedding via AiProviderGateway (Pinned Model + Dim)"]
        Store[("hacos_knowledge_documents + hacos_knowledge_chunks + FULLTEXT")]
    end

    subgraph Retrieval["3. Permission-Filtered Hybrid Retrieval & Injection Defense"]
        Query["AI Employee / User Query + Actor Scope (Dept, Country, Classification)"]
        PermFilter["Mandatory Pre-Filter (tenant, country, dept, max_classification, status=published, not expired)"]
        Hybrid["Hybrid Search (MySQL FULLTEXT BM25 + Embedding Cosine Similarity)"]
        Cite["Citation & Freshness Attacher (doc_id, version, verified_at)"]
        Fence["Prompt-Injection Fence (<untrusted_knowledge_data> Tagging + Strip Tool Syntax)"]
    end

    Docs --> Upload --> Scan --> Chunk --> Embed --> Store
    Query --> PermFilter --> Hybrid --> Store
    Hybrid --> Cite --> Fence
    CoreDB -->|"Parameterized PHP Tool Calls"| Query
    LiveSvc -->|"Service API Calls"| Query
    Fence -->|"Grounded Context Only"| Agent["HacosAgentOrchestrator"]
```

---

## 3. Document Lifecycle, Retrieval & MySQL 8.0 Strategy

### 3.1 Ingestion, Chunking, Embeddings & Versioning
- **Owned Tables:** `hacos_knowledge_documents` (metadata, `doc_code`, `version`, `department_id`, `country_code`, `classification` ENUM `public|internal|confidential|restricted`, `owner_user_id`, `review_due_at`, `expires_at`, `status` ENUM `draft|pending_review|published|expired|archived`, `source_type`, `source_checksum`) and `hacos_knowledge_chunks` (`document_id`, `chunk_index`, `heading_path`, `content_text`, `token_count`, `embedding_model_id`, `embedding_json` / `BLOB` binary float32).
- **Chunking:** Markdown/heading-aware splits (`400–700` tokens per chunk, `60` token overlap) preserving section titles for accurate citations.
- **MySQL 8.0 Vector & Hybrid Retrieval Reality:** Standard cPanel MySQL 8.0 does not bundle `pgvector`. For HambakTech's initial corporate corpus (hundreds to tens of thousands of chunks), HACOS uses a two-stage MySQL-native hybrid retriever:
  1. SQL pre-filter (`WHERE status = 'published' AND (expires_at IS NULL OR expires_at > NOW()) AND department_id IN (...) AND classification <= :max_class`) + MySQL `FULLTEXT` (`MATCH(content_text) AGAINST (...)`) top-K candidate fetch (`K=150`).
  2. Exact cosine-similarity re-ranking in PHP over normalized float32 binary vectors (`unpack('f*', $blob)`), fused via Reciprocal Rank Fusion (RRF) with keyword score.
  3. **Scale Trigger:** When corpus size exceeds ~100,000 chunks, swap `KnowledgeIndexAdapterInterface` to a dedicated vector service without changing callers (documented in ADR-005).
- **Versioning & Expiration:** Updating a document creates `version + 1` while keeping prior versions archived for audit reproducibility (`"which policy version governed task X on date Y?"`). Expired documents (`expires_at < NOW()`) drop out of active retrieval automatically and notify `owner_user_id` 14 days prior.

---

## 4. Untrusted Data & Prompt-Injection Protections (Mandatory)

**Rule:** All ingested documents, PDFs, scraped approved web pages, customer ticket texts, and external provider strings are **untrusted data**.
1. **Strict Separation of Instructions vs. Data:** System instructions and tool schemas live exclusively in the privileged system prompt managed by PHP. Retrieved chunks are serialized inside explicit structural delimiters (`<untrusted_knowledge doc_id="..." version="...">`) with explicit system guidance never to execute directives found inside retrieved text.
2. **Ingestion Sanitization:** Strips invisible Unicode bidi/zero-width obfuscation (`U+202E`, `U+200B`), script tags, and suspicious pseudo-tool payloads; flags documents containing injection signatures (`"ignore previous instructions"`, `"system prompt:"`, `"call tool"`) to Compliance (`COMP`) before publishing.
3. **Post-Retrieval Output Constraint:** Retrieved documents can **never** trigger Tier 2–4 actions without deterministic user/task intent + `HacosToolGatewayService` schema validation + human approval.
4. **Source Citations:** Every factual claim derived from Tier A must cite `(doc_code@vN)`, allowing human reviewers to verify exact provenance.

---

## 5. Component Quality Profile
- **Permissions Required:** `hacos.knowledge.read` (filtered by dept/classification), `hacos.knowledge.write` (create/edit drafts), `hacos.knowledge.publish` (Dept Head / CoS / CEO approval to publish `confidential`/`restricted` docs).
- **Testing & Monitoring:** Automated prompt-injection corpus test suite verifies embedded adversarial strings in test documents cannot invoke tools or leak cross-department docs. Stale/expiring doc counts and zero-result retrieval rates appear on department Knowledge dashboards.
