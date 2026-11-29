# Phase 03 architecture decisions

This document records the Phase 03 database design decisions and subsequent implementation clarifications. Migrations 001–005 cover the data foundation, TLOG calculations, SHIFT/EOD source summaries, and price management. Phase 12 integrates connector services into a worker; Phase 14 adds Reconciliation APIs; Phase 15 implements price management; Phase 16 adds AI-assisted invoice extraction with human verification. The natural-language Q&A tab remains a fixed demo.

## Decisions

| Decision | Reason and effect |
| --- | --- |
| Keep source artifacts immutable and model their parsed observations separately. | The connector must preserve the hub's outbox and original invoices. Artifact path, digest, source timestamps and parse outcome establish provenance; normalized rows support queries without replacing raw evidence. |
| Use a surrogate key for each parsed transaction occurrence; do not make `(store, seq)` unique. | The source repeats four sequence values. Direct XML inspection found all four pairs identical, correcting an earlier claim that one differed. A non-unique key preserves occurrences; payload hashes distinguish replay from a future genuine conflict. |
| Keep raw references plus nullable resolved FKs. | Device R9 is absent from the supplied device master. A strict required FK would block preserving the transaction. Retaining raw ID while leaving the resolved FK null records the actual uncertainty. |
| Store TLOG detail in separate line, tax, tender, gift-load and cash-drop relations. | These have different cardinalities and meanings. In particular, gift-card loads are nontaxable receipts while `GIFT` is a payment tender; a single generic amount field would blur the business rule. |
| Store monetary values as `NUMERIC`, not floating point or integer minor units. | The data/spec use decimal prices and half-up tax arithmetic; exact decimal columns preserve source amounts and calculations. PostgreSQL `NUMERIC(14,2)` is proposed for money and `NUMERIC(14,3)` for observed quantity precision. |
| Preserve source SHIFT/EOD reports separately from computed reconciliation. | Oct 4 EOD has a $10 total inconsistency; Oct 6 differs by $6.49; Oct 9 has incomplete TLOG. Separate observation and calculation rows retain what the hub reported and make every variance explainable. |
| Coordinate OUTBOX handling in one serial worker loop. | A single safe-reader snapshot is processed oldest-mtime-first, with a per-cycle batch bound and no overlapping polls. Existing TLOG and summary import services remain the only persistence path, keeping source identity and transaction boundaries consistent. |
| Reuse `source_artifact` for current file outcome; keep attempt history in structured logs for now. | The table already records hash, metadata, final parse/review outcome and error reason. Phase 12 does not need another migration because durable retry timelines are not required; a separate attempt table can be considered if operators later need historical retry queries. |
| Calculate TLOG results only when the current observation/version lacks one. | Automatic replay must never replace previously verified financial results. The worker calculates only missing observations and inserts with conflict-ignore semantics; explicit manual recalculation remains a separate command. |
| Store summary-file aggregates separately from transaction details. | SHIFT/EOD cash-drop amounts and counts summarize hub-reported activity; they are not additional TLOG cash-drop events. Separate report-level tables preserve provenance and prevent accidental double-counting. |
| Preserve each summary file occurrence and classify logical duplicates by payload digest. | Exact file replays are idempotent by source path/hash. A changed payload for the same store/date/shift (or store/date EOD) is retained as another observation and both are flagged as conflicting instead of silently replacing source facts. |
| Use source ordinals for summary child keys. | A source report may repeat tender types, account references, or other row keys. Ordinals preserve every row in the received order without inventing uniqueness rules. |
| Make reconciliation runs repeatable and tie each run to exact inputs. | Late/replayed files and source corrections can change an analysis. Run, input-artifact and variance records allow new calculations without overwriting prior findings. Missing coverage is represented as incomplete, never as zero activity. |
| Snapshot price lists instead of treating current price as timeless. | Only Oct 14 exports exist, while prior TLOG shows different prices for two variants. Snapshot-scoped item keys preserve observed catalog states without inventing effective dates. |
| Store each price change as a batch with separate item outcomes. | ACK `PARTIAL` has both applied and rejected items; flattening it to a batch boolean would lose outcomes and error messages. Nullable request fields allow recording ACK evidence even though inbox contains no request files. |
| Version invoice extractions and keep human review in separate records. | Scans, abbreviations, Cascade's amount mismatch and Greenline's handwritten receiving note require review. Candidate values must be reproducible and must not overwrite verified values or source documents. |
| Use typed decimal columns for invoice candidate and verified money. | Header/line totals and later corrections must be exact. JSONB keeps parser-specific unmodeled fields and source payload, but is not the sole storage for monetary values. |
| Keep supplier names raw until a human confirms identity mapping. | There is no supplier master and only one invoice per supplier. Automatically normalizing names could merge distinct suppliers or create unsupported supplier IDs. |
| Record natural-language answers with explicit evidence links. | The assignment requires questions grounded in business records. Explicit evidence rows make it possible to show which file/transaction/invoice supports an answer and to flag incomplete data. The current Q&A screen remains fixed demo content; no live answer execution is added in Phase 16. |
| Use the official Gemini SDK for invoice candidate extraction, then require separate human review and exact-decimal verification. | Scans vary in readability and missing amounts cannot be inferred. Structured nullable candidates retain provenance while checks and a human decision prevent model output from being treated as approved business data. Gemini credentials remain server-side. |
| Use nullable currency and timestamps when the source does not define them. | Invoice currency is not explicit in the observed documents; XML v2 timestamps lack a settled timezone in the available excerpt. Geography or store timezone must not be used to fabricate source facts. |
| Prefer CHECK constraints over premature PostgreSQL ENUM types for evolving exchange statuses. | The available specification is summarized and may omit values. Checks document known observed/contract values while allowing controlled migrations when a complete schema clarifies the contract. Stable identity relationships use FKs. |
| Constrain supplied device types with a nullable CHECK and retain the master display/location fields. | `devices.csv` contains `COUNTER` and `SELF_CHECKOUT` plus a display name; `stores.csv` contains city and state. The exchange excerpt points to the device master but does not enumerate additional types, so the check matches observed values and should be reviewed if the source domain changes. |
| Add indexes around store/business-date, sequence lookup and exception queues. | Dashboard and reconciliation filter by store/date; duplicate analysis needs raw-store/sequence lookup; review queues need status/date indexes. Avoid indexing every low-cardinality field absent a measured query. |
| Store derived transaction calculations separately and version them. | Source-reported values must remain auditable beside calculated values. Migration 003 stores transaction totals, per-tax-group results, and calculation issues with exact NUMERIC columns and a unique observation/version key, so recalculation is repeatable without altering source observations. |
| Use integer minor units with `BigInt` inside the calculation service. | JavaScript `number` cannot exactly represent every decimal operation. Parsing source decimal strings into cents and applying integer half-up rounding avoids floating-point financial calculations; PostgreSQL persists results as `NUMERIC`. |
| Keep Dashboard aggregation read-only and derive it from persisted calculations and source summaries. | Phase 13 uses existing transaction calculations, cash tenders, EOD observations, and source-artifact status instead of duplicating financial rules or creating dashboard tables. SQL `NUMERIC` is returned as text; review-required included amounts remain disclosed. An EOD-only figure is labeled as hub-reported when TLOG is absent, while unavailable or ambiguous coverage remains null. |

## Phase 13 Dashboard integration

`GET /api/dashboard` is a read-only, parameterized endpoint filtered by business date and optional store. It performs a bounded set of aggregate queries over migrations 001–004 and does not add a migration or persist Dashboard snapshots. The frontend handles display, refresh, and loading/error/empty states; it does not calculate monetary totals.

## Phase 14 Reconciliation integration

`GET /api/reconciliation` is a parameterized, read-only API filtered by business date and optional store. It reads transaction calculations, transaction tenders/drops, SHIFT/EOD observations and their tender/department/tax children. It returns monetary values as decimal strings and computes differences using integer cents in `BigInt`; the frontend only formats and displays them. It creates no reconciliation tables or snapshots, does not change migrations 001–004, and marks unsupported or incomplete comparisons explicitly. The detailed reconciliation schema in `database-schema-design.md` remains a proposal for a future persisted run/audit workflow, not a dependency of the current live comparison view. Live verification covered all 28 store-days for Oct 1–14, 2026: two mismatched and 26 needing review, with incomplete data left unavailable. API/web lint, typecheck and builds passed; 35 API tests passed and 3 DB-specific tests were skipped because no dedicated test database URL was configured.

## Scope boundaries

The schema design covers connector/file provenance, stores, TLOG transactions/calculations, SHIFT/EOD source summaries, and proposals for later dashboard/reconciliation, price, and invoice evidence. Phase 12 adds no tables. It does not add user authentication, permissions, general inventory, purchase-order receiving, payment processing, accounting posting, or AI execution tables.

## Assumptions requiring confirmation

1. `UNIQUE (store_id, change_id)` is provisional. The same change ID appears for BL01 and BL02, while the excerpt's uniqueness language does not state scope.
2. The proposed `calculated - reported` variance convention and `counted - expected` cash difference are explicit design conventions, not a source-mandated sign rule. No tolerance is invented.
3. `NUMERIC(14,2)` money capacity and three-decimal quantity scale are proposed storage precision. The contract does not fully define maximum transaction quantity, currency scale or all numeric ranges.
4. Source artifact path plus digest is modeled as the immutable source reference; exact database-vs-filesystem archive location and retention are deployment decisions.
5. Account and catalog history tables are not given effective timestamps without source evidence. The design stores snapshots; historical status/prices need dated source records.
6. Human reviewer identity is an external text reference. The assignment does not define users/authentication, so no user table is introduced.

## Open contract questions before migration

- Obtain the complete exchange schema, including JSON field optionality, XML timestamp timezone, enum lists and nested-record cardinalities.
- Confirm scope of `changeId` uniqueness and the authoritative duplicate/replay-resolution procedure.
- Define business-day cutover/timezone for TLOG and the late-file threshold/reconciliation reopening process.
- Define currency for POS events and scanned invoices, plus money precision constraints.
- Define whether status/price histories are available from the hub and how “as-of transaction” answers should be evaluated.
- Confirm invoice extraction review roles, field-level review requirements, confidence handling and source-document retention.
- Define query/answer retention and privacy policy for natural-language assistance.
- Define reconciliation tolerances, correction records and treatment of incomplete feeds.

Migration work should wait until these contract questions are answered or explicitly accepted as design assumptions.

## Phase 15 — Price List Management implementation

- Added migration `005_price_management.sql`; it is additive and introduces snapshot-scoped catalog tables plus price change batch/item tracking. Monetary columns use PostgreSQL `NUMERIC`; no floating-point money fields were added.
- Preserved source `exported` and `processed` timestamp strings where the excerpt does not specify a timezone. Database import/processing timestamps record observation time and do not claim price-effective time.
- Kept `changeId` uniqueness at `(store_id, change_id)` as the provisional scope already called out in the schema design. Both stores use the same observed identifier, so global uniqueness conflicts with the supplied examples.
- API drafts support the documented one-item `update` XML form. The optional reason field is omitted because the exchange format does not define it.
- Generated ChangeFiles are written under configurable project working directory `BRIGHTLEAF_INBOX_DIR`, default `data/runtime/inbox`, using a temporary file and no-overwrite publication. `data/source` is prohibited as an output location. Filename convention is `CHANGE_<storeId>_<changeId>.xml`; the excerpt does not define a request filename, so confirm it with the hub operator.
- Only a valid matching ACK marks a submitted request applied. A whole-file REJ marks a matched request rejected. Unknown and contradictory responses remain review-required with source artifact and payload evidence retained.
- No simulator or hub endpoint is included. Supplied ACK/REJ examples are handled; the hub's request filename and timestamp conventions must be confirmed before production use.
