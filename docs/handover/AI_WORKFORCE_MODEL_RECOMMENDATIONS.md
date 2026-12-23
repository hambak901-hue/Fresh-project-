# HAMBAK HOCOS — 75 AI Employee OpenAI Model Recommendations

**Generated:** 2026-12-22 (from live production database audit — zero mutations applied)
**Status:** `PENDING CEO ACTION` — Do **not** assign model IDs until `OPENAI_PROD` (`prv_openai_prod`) has a live API key, passes **Health Test**, and runs **Sync Models** (`GET /v1/models`).

## Governance & Cost Rules
- **No fabricated IDs or prices:** Specific OpenAI model slugs and token pricing are intentionally **not** hardcoded here; select only real synced models returned by `OPENAI_PROD` after checking current OpenAI Platform pricing.
- **Budget note:** Confirm hard & soft monthly spend caps in OpenAI Platform (`HAMBAK-HOCOS-PRODUCTION`). A `$100` budget cap is a spend ceiling, not free credit.
- **Current live state (2026-12-22):** `74/75` AI employees have `primary_model_id = NULL` and `fallback_model_id = NULL`. Only `AIDEV` (`MR CRIS`) has bound models (`openai:gpt@6-luna` / `anthropic:claude@haiku-5.5`), both belonging to unhealthy/circuit-open `RUNWARE` (45/45 failures, `AI_INSUFFICIENT_CREDITS`). **0/75 AI employees currently have a working healthy live LLM.**
- **Reporting structure note:** `73/75` AI employees have reporting links (`rep = true`). The 2 top-level heads without `reports_to` are `AIE-EXEC-COS` (Hambak AI Chief of Staff) and `AIE-COMP-MGR` (Compliance Manager AI — Independent Oversight), which report directly to the CEO / Board.

## Tier Summary
| Tier | Intended OpenAI Class (select from synced `OPENAI_PROD` list) | Fallback Class | Recommended Employee Count |
| --- | --- | --- | ---: |
| Tier 1 — Reasoning / Flagship | Flagship reasoning / primary chat model | Balanced mid-tier chat model | 7 |
| Tier 2 — Balanced Analysis | Balanced structured-output chat model | Fast low-cost chat model | 27 |
| Tier 2 — Operational / Technical | Balanced structured-output chat model | Fast low-cost chat model | 22 |
| Tier 3 — Fast High-Volume | Fast low-cost chat model | Balanced structured-output chat model | 19 |
| **Total** | | | **75** |

## Full 75-Employee Readiness & Recommendation Matrix

### Department: `ACAD` (6 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-ACAD-MGR` | Academy Manager AI | Academy Manager | Yes | Y/Y/3/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-ACAD-ADM` | Admission Officer AI | Admission Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-ACAD-ASM` | Assessment Officer AI | Assessment Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-ACAD-INS` | Instructor Coordinator AI | Instructor Coordinator | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-ACAD-LMS` | LMS Administrator AI | LMS Administrator | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-ACAD-SUP` | Student Support AI | Student Support Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |

### Department: `API` (5 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-API-MGR` | API Operations Manager AI | API Operations Manager | Yes | Y/Y/3/2 | Yes | Yes | NULL / NULL | Tier 1 — Reasoning / Flagship |
| `AIE-API-DOC` | API Documentation AI | API Documentation Specialist | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-API-DVR` | Developer Relations AI | Developer Relations Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-API-INT` | Integration Engineer AI | Integration Engineer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-API-SUP` | API Support AI | API Support Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |

### Department: `COMP` (5 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-COMP-MGR` | Compliance Manager AI | Compliance Manager (Independent Oversight) | Yes | Y/Y/3/2 | CEO Direct | Yes | NULL / NULL | Tier 1 — Reasoning / Flagship |
| `AIE-COMP-AUD` | Audit Coordinator AI | Audit Coordinator | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-COMP-CTL` | Internal Control AI | Internal Control Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-COMP-PRV` | Privacy Officer AI | Privacy Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-COMP-RSK` | Risk Analyst AI | Risk Analyst | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |

### Department: `CS` (6 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-CS-MGR` | Customer Service Manager AI | Customer Service Manager | Yes | Y/Y/3/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-CS-CMP` | Complaints Resolution AI | Complaints Resolution Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-CS-CX` | Customer Experience AI | Customer Experience Analyst | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-CS-ESC` | Escalation Officer AI | Escalation Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-CS-SUP1` | Support Officer AI (General) | Customer Support Officer — General & Account | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-CS-SUP2` | Support Officer AI (Services) | Customer Support Officer — Identity & VTU | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |

### Department: `DES` (5 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-DES-DIR` | Creative Director AI | Creative Director | Yes | Y/Y/3/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-DES-BQO` | Brand Quality AI | Brand Quality Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-DES-GFX` | Graphic Designer AI | Graphic Designer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-DES-UIX` | UI/UX Designer AI | UI/UX Designer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-DES-VID` | Video & Media AI | Video & Media Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |

### Department: `DEV` (9 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIDEV` | MR CRIS | Software Developer (AI Advisor) | Yes | Y/Y/3/4 | Yes | Yes | `mdl_aaf27c7af7bcf2d5` / `mdl_2d329b044c9df13c` (RUNWARE blocked) | Tier 1 — Reasoning / Flagship |
| `AIE-DEV-BE` | Backend Developer AI | Backend Developer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-DEV-DB` | Database Engineer AI | Database Engineer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-DEV-DEP` | Deployment Prep AI | Deployment Prep Specialist | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-DEV-FE` | Frontend Developer AI | Frontend Developer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-DEV-INT` | API Integration AI | API Integration Specialist | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-DEV-PHP` | PHP Specialist AI | PHP Specialist | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-DEV-QA` | Testing & QA AI | Testing & QA Engineer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-DEV-RCT` | React Specialist AI | React Specialist | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |

### Department: `EXEC` (5 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-EXEC-COS` | Hambak AI Chief of Staff | Chief of Staff (AI Executive Coordinator) | Yes | Y/Y/3/4 | CEO Direct | Yes | NULL / NULL | Tier 1 — Reasoning / Flagship |
| `AIE-EXEC-EA` | Executive Assistant AI | Executive Assistant | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-EXEC-PERF` | Performance Monitor AI | Performance Monitoring Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-EXEC-RES` | Executive Research AI | Executive Research Analyst | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-EXEC-STRAT` | Strategy & Planning AI | Strategy & Planning Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |

### Department: `FIN` (6 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-FIN-MGR` | Finance Manager AI | Finance Manager | Yes | Y/Y/3/2 | Yes | Yes | NULL / NULL | Tier 1 — Reasoning / Flagship |
| `AIE-FIN-ACCT` | Accountant AI | Accountant | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-FIN-PRICE` | Pricing & Profitability AI | Pricing & Profitability Analyst | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-FIN-RECON` | Wallet Reconciliation AI | Wallet Reconciliation Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-FIN-REV` | Revenue & Expense AI | Revenue & Expense Analyst | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-FIN-RPT` | Financial Reporting AI | Financial Reporting Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |

### Department: `HR` (5 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-HR-MGR` | HR Manager AI | HR Manager | Yes | Y/Y/3/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-HR-PRF` | Staff Performance AI | Staff Performance Analyst | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-HR-REC` | Recruitment Officer AI | Recruitment Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-HR-TRN` | Training & Development AI | Training & Development Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-HR-WFC` | Workforce Coordinator AI | Workforce Coordinator | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |

### Department: `MKT` (6 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-MKT-MGR` | Marketing Manager AI | Marketing Manager | Yes | Y/Y/3/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-MKT-BRD` | Brand Officer AI | Brand Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-MKT-CMP` | Campaign Analyst AI | Campaign Analyst | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-MKT-CNT` | Content Strategist AI | Content Strategist | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-MKT-GDC` | Graphic Design Coordinator AI | Graphic Design Coordinator | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-MKT-SOC` | Social Media AI | Social Media Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |

### Department: `OPS` (6 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-OPS-MGR` | Operations Manager AI | Operations Manager | Yes | Y/Y/3/2 | Yes | Yes | NULL / NULL | Tier 1 — Reasoning / Flagship |
| `AIE-OPS-DOC` | Document Verification AI | Document Verification Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-OPS-FULF` | Service Fulfilment AI | Service Fulfilment Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-OPS-MAN` | Manual Application AI | Manual Application Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-OPS-ORD` | Order Monitoring AI | Order Monitoring Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-OPS-QA` | Operations QA AI | Quality Assurance Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |

### Department: `SALES` (6 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-SALES-MGR` | Sales Manager AI | Sales Manager | Yes | Y/Y/3/2 | Yes | Yes | NULL / NULL | Tier 2 — Balanced Analysis |
| `AIE-SALES-ANL` | Sales Analyst AI | Sales Performance Analyst | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-SALES-BD1` | Enterprise BD AI | Business Development Officer — Enterprise | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-SALES-BD2` | Reseller BD AI | Business Development Officer — Resellers | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-SALES-LED` | Lead Generation AI | Lead Generation Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |
| `AIE-SALES-PRT` | Partnership Officer AI | Partnership Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 3 — Fast High-Volume |

### Department: `TECH` (5 AI employees)

| Code | Name | Title | Head | JD/KB/Tools/Perms | Rep Link | Login Blocked | Current Primary/Fallback | Recommended Tier |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- | --- |
| `AIE-TECH-MGR` | Infrastructure Manager AI | Infrastructure Manager | Yes | Y/Y/3/2 | Yes | Yes | NULL / NULL | Tier 1 — Reasoning / Flagship |
| `AIE-TECH-API` | API Monitoring AI | API Monitoring Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-TECH-DBA` | Database Administrator AI | Database Administrator | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-TECH-SEC` | Security Operations AI | Security Operations Officer | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |
| `AIE-TECH-SYS` | Systems Administrator AI | Systems Administrator | No | Y/Y/2/2 | Yes | Yes | NULL / NULL | Tier 2 — Operational / Technical |

## Safe Rollout Order (After CEO Connects `OPENAI_PROD`)
1. Enter key in **Admin > HOCOS > AI Providers > Edit `OPENAI_PROD`** (write-only encrypted field).
2. Run **Health Test** and verify `health_status = healthy` with an authenticated HTTP 200 response.
3. Run **Sync Models** to populate real OpenAI model IDs and inspect pricing/capabilities.
4. Pilot **Tier 1 leads first** (`AIE-EXEC-COS`, `AIDEV`, `AIE-COMP-MGR`, `AIE-FIN-MGR`, `AIE-TECH-MGR`, `AIE-API-MGR`, `AIE-OPS-MGR`) with low RPM/budget limits.
5. Review usage logs, latency, and error rates before approving rollout to the remaining 68 employees.
