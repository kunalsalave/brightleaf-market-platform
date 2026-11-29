# Database Planning

## Source design and status

This document summarizes [database-schema-design.md](../database-schema-design.md) and [database-erd.md](../database-erd.md). Those Phase 03 artifacts are the schema source of truth. This is an explanation of the proposed PostgreSQL design only: no database, tables or migrations have been created.

The model serves only the five mandatory modules. It records immutable source evidence, normalized queryable observations, separate calculations, price-change results, invoice extraction/review and evidence-linked answers. It retains both a raw payload and typed fields where that is necessary to preserve the source and support reliable queries.

## Entity groups and responsibilities

### Store reference and connector evidence

- **`store`** — store identity, display/address/timezone metadata. Primary key: `store_id`.
- **`device`** — store-local device and known type. Composite primary key: `(store_id, device_id)`; store FK. A source device that is not in the master, such as R9, is kept as a raw ID on the transaction observation with a null resolved-device FK.
- **`staff`** — store-local staff references. Composite primary key: `(store_id, staff_id)`; store FK.
- **`business_account`** — account ID, home store, supplied limit/terms/current status and source file. Account PK is `account_id`; home store FK. The source is a current snapshot, not an effective-dated history.
- **`source_artifact`** — source path/name, format/category, source and observation dates, digest, byte length, parser outcome and optional resolved store. PK: `artifact_id`; `(relative_path, sha256)` unique. Source files remain immutable at their file location.
- **`artifact_processing_attempt`** — one row per processing attempt, linked to its artifact and optionally a result artifact. PK: `attempt_id`; `(artifact_id, attempt_no)` unique. Retry policy itself remains unspecified.

### Transaction observations

- **`transaction_observation`** — each physical parsed event occurrence, linked to its source artifact and record locator. PK: `observation_id`; `(artifact_id, record_locator)` unique. It stores raw store/sequence IDs, nullable resolved references, business date, event details, parsed totals, payload digest and source JSON.
- Its `source_seq` is **not globally or store-locally unique in storage**. The sample repeats four sequence IDs. Although Phase 02 reported different payloads for 101026, reinspection found all four pairs identical. A non-unique lookup on raw store/sequence identifies repeats while each observation remains preserved.
- **`transaction_line`**, **`transaction_tax`**, **`transaction_tender`**, **`gift_card_load`** and **`cash_drop_detail`** are child tables with FKs to the observation. Their primary keys include the parent key and source line/tax/tender/load identity. Refund values stay signed; void lines remain source evidence; GIFT tender and gift-card load remain separate concepts.
- Transaction item rows do not require a FK to the latest catalog. Historical sold item keys are absent from the Oct 14 PRICELIST, so requiring a current-catalog match would lose legitimate historical evidence.

### Source summaries and reconciliation

- **`shift_report_observation`** and **`eod_report_observation`** retain every hub report occurrence and its original values/payload. Their child tables (`shift_tender_total`, `eod_tender_total`, `eod_department_total`, `eod_tax_total`, `eod_account_charge`) normalize repeated categories with composite PKs and report FKs.
- **`reconciliation_run`** stores a run for a store/business date, rule version and coverage/result status.
- **`reconciliation_input`** links a run to the exact source artifacts used, with a composite PK.
- **`reconciliation_variance`** stores reported and calculated values, difference, count differences and status. Nullable numbers mean unavailable evidence, not zero.
- **`cash_reconciliation`** stores opening float, net cash tenders, completed drops, expected cash, counted cash and difference, linked to the run and SHIFT source observation.

This separation preserves the Oct 4 EOD $10 inconsistency, the Oct 6 $6.49 difference and the Oct 9 completeness gap without editing hub reports. Missing TLOG remains an explicit coverage status.

### Price snapshots and outcomes

- **`price_list_snapshot`** is a dated store catalog export linked one-to-one to its source artifact.
- **`catalog_department`**, **`catalog_tax_group`** and **`catalog_item`** are snapshot children. Catalog item PK is `(snapshot_id, item_code, variant)`; composite FKs keep its department and tax group within the same snapshot.
- **`price_change_batch`** stores store, change ID, request/result artifact links, timestamps and overall result. Proposed unique key `(store_id, change_id)` is provisional because the full spec does not clarify scope.
- **`price_change_item`** stores each item action, requested values when known, APPLIED/REJECTED result and hub error fields. Its PK is `(batch_id, item_no)` and FK is to its batch.

Request fields can be null for ACK-only records because no source inbox request is supplied. A PARTIAL batch retains all item rows and is never flattened into a boolean success.

### Invoice extraction, human review and questions

- **`supplier`** stores supplier display names only after identity mapping; no supplier master was provided.
- **`invoice`** links one original document artifact to printed header values and optional supplier/store associations.
- **`invoice_extraction`** stores a versioned extraction attempt and typed decimal candidate totals; **`invoice_extracted_line`** stores extracted items, amounts and page/source locator.
- **`invoice_review`** stores each human review; **`invoice_header_review`** and **`invoice_line_review`** keep verified values separate from candidates.
- **`assistant_query`** stores a question/answer record only subject to later retention policy. **`assistant_evidence`** links each cited item to exactly one source artifact, transaction, shift/EOD report, invoice or extraction.

No authentication/user table or invoice-posting/receiving table is proposed. A reviewer is referenced as external text because identity management is outside the supplied requirements.

## Keys and relationships

Surrogate identity keys are used for source/artifact occurrences and workflows. Natural identifiers remain raw text so leading zeroes and original formatting survive. Master relationships use FKs when resolved; nullable FKs preserve unknown references. Child detail records reference their parent observations/reports with FKs. Composite PKs prevent duplicate child line numbers within one parent without constraining separate source occurrences.

See the full ERD in [database-erd.md](../database-erd.md). It is consistent with the table names and relationship groups above.

## Exact decimal handling

The design uses PostgreSQL `NUMERIC`, not binary floating point, for money. Proposed general monetary fields are `NUMERIC(14,2)`; catalog prices use `NUMERIC(8,2)` to represent the exchange rule up to 999.99; observed quantity precision is `NUMERIC(14,3)`. These are design capacities and should be checked against the full contract. Tax rates use `NUMERIC(7,6)`. Store source amounts as reported; compute with exact decimal arithmetic and documented half-up rounding. Currency is nullable where source currency is not known—do not infer it from store address.

Money values that also appear inside a raw JSON payload are retained for provenance, but typed money columns are the query/calculation representation. Reported and calculated amounts remain separate.

## Assumptions and unresolved questions

- Confirm store-scoped `change_id` uniqueness, timestamp timezone/business-day cutoff, currency and numeric limits with the complete hub contract.
- No automatic canonical selection for duplicate event sequence conflicts. The supplied repeated pairs are identical; the canonical resolution policy for a future genuine conflict remains open.
- No account-status or catalog effective-date history is inferred from current snapshots.
- Reconciliation sign convention/tolerance and correction workflow need owner agreement.
- Source archive location/retention, invoice review policy and natural-language query retention are open.
- Phase 03 intentionally documents a design and does not authorize DDL, migrations or application code.
