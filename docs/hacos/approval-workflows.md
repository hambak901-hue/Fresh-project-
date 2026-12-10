# Area L — Approval Workflows & Decision Gates (`docs/hacos/approval-workflows.md`)

**Status:** Phase E Implemented Locally (`HacosApprovalService`, `HacosGovernanceController`, `HacosApprovalsPage.tsx`, `hacos_approvals`, `hacos_approval_history` — Tier 1–4 classification, anti-self-approval, CEO Tier 4 enforcement, hard-blocked AI actions, SHA-256 payload lock)

---

## 1. Four-Tier Action Classification

| Tier | Classification | Permitted Actors | Approval Authority | Examples |
|---|---|---|---|---|
| **Tier 1** | **Independently Permitted** | Active AI employees (within allowlist/budget) & authorized staff | None (logged & audited) | Read-only BI analytics, internal RAG search, incident triage summaries, task status notes, draft copy/reports, staging dry-run diagnostics. |
| **Tier 2** | **Supervisor Approval** | Initiated by AI employee or junior staff | **Human Department Head / Manager** (or CoS for cross-dept coordination) | Publishing internal SOPs/FAQs, approving non-financial Marketing creative assets, resolving operational task revisions, reassigning department deadlines. |
| **Tier 3** | **Authorized Human Approval** | Initiated by AI employee, staff, or CoS (proposal only) | **Explicitly Permitted Human Admin** (`accounting_adjust`, `routing_config`, `staff`, etc.) — **never AI, never CoS alone** | Sensitive customer communications/mass broadcasts, manual desk result release overrides, non-critical feature flag toggles, provider failover switch (pre-vetted), customer account lock/KYC override. |
| **Tier 4** | **CEO Approval (Supreme Gate)** | Initiated by Dept Head / CoS / Admin / AI proposal | **CEO (`ceo` / `superadmin`) with Step-Up MFA Verification** | Money transfers, wallet balance adjustments/credits/debits, customer refunds, financial adjustments, production deployments, production DB migrations/DDL, security config changes (`.htaccess`, CORS, rate limits), credential/key rotation, external legal/vendor commitments, AI permission/budget ceiling increases, multi-country launches. |

---

## 2. Mandatory Human / CEO Approval Coverage Checklist

All 12 high-risk action classes **must** enforce `decided_by_actor_type === 'human'` and **prohibit** AI or CoS bypass:
1. Money transfers → **Tier 4 (CEO + Human Finance Co-Sign)**
2. Wallet balance changes → **Tier 4 (CEO + `WalletService` audit ref)**
3. Refunds → **Tier 3/4 (Human Finance + CEO above threshold; preserves `RefundGuardService`)**
4. Financial adjustments → **Tier 4 (CEO / `accounting_adjust` + dual review)**
5. Production deployments → **Tier 4 (CEO + Staging QA Sign-off)**
6. Production database changes → **Tier 4 (CEO + Verified SQL Migration + Backup Snapshot)**
7. Security-sensitive configuration changes → **Tier 4 (CEO + Compliance Review)**
8. Credential rotation → **Tier 4 (CEO + Zero-Plaintext Vault Flow)**
9. External commitments (contracts, vendor pricing) → **Tier 4 (CEO)**
10. Sensitive customer communications (incidents, mass push/email) → **Tier 3 (Human Admin/CS Head; CEO for SEV-1 outages)**
11. Changes to AI permissions, tools, or budgets above cap → **Tier 4 (CEO)**
12. Actions with significant legal or compliance implications → **Tier 4 (CEO + Compliance Advisory Sign-off)**

---

## 3. Approval Workflow Diagram (Deliverable 8)

```mermaid
flowchart TD
    Req["Action Requested\n(Human / AI Proposal / Tool Gateway)"] --> Classify{"HacosPolicyClassifier\nDetermine Tier (1-4)"}

    Classify -->|"Tier 1"| ExecDirect["Execute via Tool Gateway + Audit"]
    Classify -->|"Tier 2, 3, or 4"| CreateRec["Create hacos_approvals Record\n(status=pending, expires_at, payload_hash)"]

    CreateRec --> SelfCheck{"Anti-Self-Approval Check:\nApprover != Requestor AND Approver is Human"}
    SelfCheck -->|"Violated"| Deny["403 SELF_APPROVAL_FORBIDDEN + Audit"]
    SelfCheck -->|"Valid Routing"| Notify["Notify Designated Approver(s)\n(In-App + WebPush + Email)"]

    Notify --> Wait{"Decision / SLA Timer"}
    Wait -->|"SLA Warning"| Escalate["Escalate Reminder -> CoS / CEO"]
    Wait -->|"Expires"| Expired["status = expired\n(Re-submission Required)"]
    Wait -->|"Cancelled by Requestor"| Cancelled["status = cancelled"]
    Wait -->|"Rejected"| Rejected["status = rejected\n(Task Closed / Revised; AI Cannot Re-open)"]
    Wait -->|"Approved"| MfaCheck{"Tier 3/4 Step-Up MFA & Password/PIN Valid?"}

    MfaCheck -->|"No"| Wait
    MfaCheck -->|"Yes"| Token["Issue Single-Use Approval Token\n(Bound to payload_hash & TTL)"]
    Token --> Execute["Execute Action Atomically & Mark Consumed\n(hacos_approval_history + AdminAuditService)"]
```

---

## 4. Approval Data Contract & Anti-Bypass Safeguards

- **Approval Records (`hacos_approvals` & `hacos_approval_history`):** Stores `approval_code`, `tier` (2/3/4), `action_type`, `resource_type`, `resource_id`, `payload_snapshot_json`, `payload_sha256`, `reason`, `risk_summary`, `requested_by_type` (`human|ai_employee`), `requested_by_id`, `required_role`, `status` (`pending|approved|rejected|expired|cancelled|consumed`), `decided_by_user_id`, `decision_note`, `mfa_verified_at`, `expires_at`, `consumed_at`.
- **Payload Tamper Protection:** When an approval is granted, the single-use execution token is cryptographically bound to `payload_sha256`. Any attempt to alter target amount, user, or SQL script between approval and execution fails closed (`409 APPROVAL_PAYLOAD_MISMATCH`).
- **Strict Anti-Self-Approval & Anti-AI Rule:**
  1. `decided_by_user_id` **must** exist in `users` with an active human console role (AI employees have no entry in `users`).
  2. `decided_by_user_id !== requested_by_id` (enforced in PHP + SQL check logic; CEO direct self-initiated actions still require MFA step-up + independent audit log entry, and financial adjustments preserve dual-control accounting rules).
  3. Expiry default: Tier 2 (`48h`), Tier 3 (`24h`), Tier 4 (`12h` or `4h` for production deploys). Expired approvals cannot be resurrected—a fresh request is required.
