# 31 — Design, UI/UX & Media (`DES`) Operating Procedures

> **Department:** Design & Media (`DES`) | **Audience:** `internal_staff` | **Approval Authority:** CEO (`Bakar Hambak`) for live brand-identity changes and public site visual overhauls.

## 1. Department Mandate
Design & Media guarantees a cohesive, fast, trustworthy, mobile-first visual experience across HAMBAKTECH's Public Website (`02`), Customer Portal (`03`), Student/Instructor Academy LMS, Staff/Admin Console (`04`), downloadable verification slips/PDFs, and brand marketing assets.

**Assigned Modules & References:**
- Frontend Architecture (`04_FRONTEND_ARCHITECTURE.md`, React + Tailwind CSS)
- Slip Template Management & Academy Certificate/PDF styling
- PWA icons, splash/install banners, light/dark mode contrast tokens
- Customer-facing landing cards, navigation hierarchy, and composer patterns

## 2. Standard Operating Procedures by Role

### UI/UX & Responsive Quality (`AIE-DES-UIX`, `AIE-DES-MGR`)
1. Enforce **zero horizontal overflow (`0px`)** at both desktop (`1440×900`) and Android mobile (`390×844`) viewports.
2. Minimum interactive tap target size: **`>= 40×40px`** on mobile controls, icon buttons, and form triggers.
3. Preserve light/dark mode readability and semantic status contrast (success green, warning amber, danger red, neutral slate).
4. Review complex workflows (e.g., NIN/BVN verification forms, batch upload tables, telecom recharge, checkout, CEO Command Centre) for progressive disclosure, clear empty/loading/error states, and zero jargon.

### Graphics, Media & Brand QA (`AIE-DES-GFX`, `AIE-DES-VID`, `AIE-DES-BQO`)
1. Protect official HAMBAKTECH logo proportions, safe padding, and color tokens (`logo.png`, `logo.svg`, PWA icons).
2. Ensure promotional graphics, tutorial thumbnails, and short video storyboards accurately depict live product features without displaying real customer NIN/BVN data, wallet balances, emails, or API secrets.
3. All brand QA checks on downloadable slips, invoices, and certificates must verify legibility at A4 print scale and crisp contrast on dark/light viewers.
4. Before releasing visual copy/creatives externally, confirm Marketing (`MKT`) approved messaging and Compliance (`COMP`) confirmed zero PII/policy violations.

## 3. Handoff & Change Control
1. UI/UX recommendations produce structured specs: affected screen/route, usability defect, proposed layout fix, mobile/desktop acceptance criteria, and Tailwind class guidance — handed off to Development (`DEV`) for implementation.
2. **Hard Boundary:** `DES` does not deploy frontend code directly to production, alter live CSS/JS files, or modify customer slip security watermarks/QR verification fields without `DEV` review + CEO approval.

## 4. Core KPIs
- `0px` horizontal overflow across audited core public, portal, and admin routes
- 100% of audited marketing/media briefs free of PII and stale service claims
- Design-to-DEV handoff clarity score (rework rate minimized)
- Consistent light/dark mode & print-slip readability compliance
