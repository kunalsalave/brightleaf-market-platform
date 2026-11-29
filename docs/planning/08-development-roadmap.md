# Development Roadmap

## Completed planning phases

| Phase | Status | Deliverables |
| --- | --- | --- |
| Phase 01 — Project Setup | Complete | pnpm/Turborepo monorepo, React/Vite frontend scaffold, Express API scaffold, worker scaffold, shared packages and setup documentation. The apps start; no business features or DB connection are present. |
| Phase 02 — Dataset and Business Requirements Analysis | Complete | Read-only data inventory and analysis, exchange-format findings, business rules, edge cases and requirements for the five mandatory modules. `data/source/inbox/` exists empty. |
| Phase 03 — Database Architecture and Schema Design | Complete | Design-only normalized PostgreSQL model, Mermaid ERD and architecture decisions. No database tables or migrations were created. |

## Proposed implementation sequence

The following phases are recommendations for future work, not activated phases or additional assignment requirements. No implementation has started in this planning task.

| Proposed phase | Dependencies | Expected deliverables | Verification checkpoint and gate to next phase |
| --- | --- | --- | --- |
| **Phase 04 — Contract and foundation decisions** | Phase 01–03 complete | Resolve/record full exchange schema access, change ID scope, timestamp/currency behavior, duplicate authority, late/retry policy, API validation approach, database access/migration tooling, exact decimal package and AI data policy. | Decisions are approved or explicitly tracked as assumptions. No unresolved ambiguity is silently encoded into a migration or parser. |
| **Phase 05 — Database implementation foundation** | Phase 04 decisions; Phase 03 design | PostgreSQL migrations for the approved schema, connection/pooling, seed/import strategy for master snapshots, repository boundaries and migration documentation. | Fresh database can migrate and roll back according to policy; key constraints and exact-decimal behavior are verified; no source dataset is rewritten. |
| **Phase 06 — Hub File Connector** | Database foundation; confirmed hub contract and file-share access | Read-only OUTBOX discovery/import; supported XML/JSON/CSV parsing; immutable artifact/record occurrence tracking; safe atomic INBOX change writing; ACK/REJ ingestion and operator-visible file status. | Fixture checks cover all supplied formats, `.tmp` handling, original-file immutability, repeated and conflicting sequences, unknown references, malformed input and retry behavior approved by the contract. |
| **Phase 07 — Reconciliation and Business Dashboard** | Connector provides trusted observations and coverage status | Transaction/tax/tender calculations, SHIFT/EOD comparison, cash reconciliation, store/date dashboard and exception drill-down. | Golden calculations reproduce documented examples, including per-transaction half-up tax; Oct 4/6/9 discrepancies and the 19 missing store-days appear accurately; incomplete data never displays as zero. |
| **Phase 08 — Price List Management** | Connector inbox/outbox flow; catalog snapshots | Browse snapshots, validate change batches, write requests safely and display full ACK/REJ item outcomes. | Boundary/contract tests cover variant, price, description, whole-file rejection, partial ACK and repeated change ID. No rejected item appears applied; full contract questions are resolved. |
| **Phase 09 — AI Features** | Source artifacts, invoice and evidence model; review policy; approved provider/data policy | Invoice extraction drafts, deterministic arithmetic checks, human verification, and evidence-grounded natural-language answers. | Representative text/raster invoice checks flag Cascade and Greenline cases; no automatic posting or invented tax/currency; Q&A citations and missing-data caveats verified; provider calls remain server-side. |
| **Phase 10 — Cross-module verification and release readiness** | All five modules implemented | Integration runbook, operational monitoring and support notes, accessibility/security/performance review, release/deployment plan. | End-to-end flows pass with real/approved fixture data; build, lint, typecheck and agreed test suites pass; source handling, credentials and unresolved limitations are reviewed. |

## Dependency map

```mermaid
flowchart LR
    P1[Phase 01 scaffold] --> P2[Phase 02 requirements and data evidence]
    P2 --> P3[Phase 03 schema design]
    P3 --> P4[Proposed: contract and foundation decisions]
    P4 --> P5[Proposed: database implementation]
    P5 --> P6[Proposed: Hub File Connector]
    P6 --> P7[Proposed: Reconciliation and Dashboard]
    P6 --> P8[Proposed: Price List Management]
    P5 --> P9[Proposed: AI Features]
    P6 --> P9
    P7 --> P10[Proposed: integration and release readiness]
    P8 --> P10
    P9 --> P10
```

## General phase exit conditions

- Requirements and exchange behavior used by the phase are source-backed or clearly accepted as an assumption.
- Data integrity is preserved; source reports and calculated results remain separate.
- The phase's acceptance checks pass and defects have an explicit disposition.
- API/UI output exposes data coverage and source evidence where relevant.
- Documentation and operational instructions are updated before dependent work begins.

The source dataset itself has known coverage gaps: BL02 has no TLOG, BL01 has no TLOG Oct 10–14, and Oct 9 BL01 has 119 events against EOD's 205. Those gaps are analysis limitations; they must not be “fixed” by generating dummy business data.

## Later implementation progress — Phase 13 Dashboard integration

**Status: Implemented and verified.** The existing React Dashboard now reads real records from `GET /api/dashboard`, filtered by business date and optional store. The endpoint uses the already-applied migrations 001–004, adds no schema or migration, and keeps transaction-derived and hub-reported values distinguishable. Review-required included amounts are disclosed; missing or ambiguous source values are not represented as zero. API/frontend lint, typecheck, tests, and production builds passed. Three PostgreSQL integration tests remain skipped when `TEST_DATABASE_URL` is not configured; the development endpoint was separately verified read-only against `brightleaf_dev`.

## Later implementation progress — Phase 14 Reconciliation integration

**Status: Implemented and verified.** `GET /api/reconciliation` reads existing TLOG calculations, transaction tender/drop details, SHIFT/EOD reports and supported department/tax/tender children. The existing Reconciliation UI now requests actual database values and provides store/date/status filters, coverage and review disclosure, per-shift cash, compatible tender comparisons, department/tax comparisons, source references and a details modal. Exact cents are used for variances. No database migration or write was added. Read-only endpoint checks against the development `brightleaf_dev` database covered all 28 store-days from Oct 1–14, 2026: 2 mismatched and 26 needing review. Oct 4/6 amount differences and Oct 9 incomplete coverage are visible; TLOG-based comparisons remain unavailable for dates with no TLOG. API tests: 35 passed, 0 failed, 3 database integration tests skipped without `TEST_DATABASE_URL`. API/web lint, typecheck and production builds passed. Browser checks passed for tour first/return behavior, filters, details modal, responsive sizes, page overflow and console errors.
