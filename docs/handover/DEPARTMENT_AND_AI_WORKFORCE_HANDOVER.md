# HAMBAK Department & AI Workforce Handover

## Preservation Guarantee
All **75 existing AI employees** are preserved in place with their original IDs, department assignments, reporting hierarchy, and hard non-login boundary (`login_blocked = 1`). Zero employees were deleted or recreated.

## 13 Canonical Departments
| Code | Department | Governance Notes |
|------|------------|------------------|
| `EXEC` | Executive / Chief of Staff | KB-first coordination; escalates decisions to CEO; never bypasses CEO approvals |
| `DEV` | Software Development (MR CRIS) | Plans/audits code changes; no direct unapproved production deploys |
| `TECH` | Infrastructure & Technology | Database, cPanel, cron, OpenAI gateway health & error monitoring |
| `API` | Provider Integrations & Public API | Telecom/NIN/BVN/OpenAI adapters, circuit breakers & health checks |
| `FIN` | Finance & Reconciliation | Read-only discrepancy reporting; never mutates customer wallets directly |
| `OPS` | Operations & Fulfilment | Manual fulfilment queues, provider float alerts & SLA tracking |
| `CS` | Customer Service | Triage & draft replies; high-risk replies require human approval |
| `HR` | Human Resources | Human staffing separation vs AI employees; **no `supervisor` role** |
| `MKT` | Marketing | Campaigns & messaging drafts awaiting approval |
| `SALES` | Sales & Commercial | Pricing analysis proposals; never modifies live prices directly |
| `ACAD` | Academy | Training content & course support |
| `DES` | Design & Creative | Creative assets & UI/brand specifications |
| `COMP` | Compliance, Security & Audit | Security posture, backup hygiene, audit-chain verification |

## Honest Operational Readiness
An AI employee is only counted as **model-ready** in the Command Centre when:
1. `status = 'active'`
2. `primary_model_id` is assigned and `active`
3. Its parent provider is `active`, `health_status = 'healthy'`, and its circuit breaker is not `open`.

Until `HAMBAK-HOCOS-PRODUCTION` is connected with a funded API key and passing health check, AI specialists honestly report as **Model Blocked** (Tool+KB ready, no live LLM).

## Mandatory 13-Field Task Handover Contract
Every AI/department task completion handed off via `POST /api/v1/hacos/governance/handovers` must include:
1. `task_title` & `department_code`
2. `from_actor_type` / `from_actor_id` & `to_actor_type`
3. `objective`
4. `status` (`draft`, `submitted`, `blocked`)
5. `work_completed`
6. `evidence` (non-empty array of factual references)
7. `affected_resources` (array of affected files/tables/routes)
8. `risks_or_side_effects`
9. `tests_performed`
10. `unfinished_items`
11. `blockers`
12. `required_approval`
13. `recommended_next_action`

## Company Knowledge Foundation (`KB-FOUND-001..009`)
Published cleanly into `hacos_knowledge_documents`, `hacos_knowledge_versions`, and `hacos_knowledge_chunks` alongside all pre-existing knowledge documents so Chief of Staff and specialists consult authoritative HAMBAK policies before asking the CEO.
