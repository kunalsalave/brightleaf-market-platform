# Store Data Connector Implementation Plan

## Phase 12 implementation update: centralized automatic OUTBOX worker

`apps/worker/src/index.ts` now validates its settings and configured folders, verifies PostgreSQL connectivity, bootstraps the existing store/device/staff masters, runs an immediate processing cycle, and polls periodically. It uses the existing safe reader, which hashes/parses the same stable byte buffer and orders files by filesystem modification time with a deterministic path tie-break. The worker selects at most `CONNECTOR_BATCH_PROCESSING_LIMIT` outstanding files per cycle and prevents overlapping cycles.

Supported routing is limited to TLOG XML, SHIFT XML/JSON, and EOD XML/JSON. These route through the existing transaction and summary import services. Persisted file/observation state is checked first so restart scans skip complete inputs. TLOG processing then invokes `calculateUncalculatedForArtifacts`; this path filters out existing calculation versions and inserts with conflict-ignore behavior, so automatic replay does not rewrite calculations. ACK, REJ, PRICELIST, unsupported TLOG JSON and other unsupported files do not enter business workflows; they are recorded or updated as `NEEDS_REVIEW`/`REJECTED` with a deferral/format explanation.

Transient database errors retry up to `CONNECTOR_MAX_RETRY_ATTEMPTS`, with linearly increasing `CONNECTOR_RETRY_DELAY_MS` waits. Unstable or temporarily unreadable files are reread through the safe reader within the same bounded limit and are retried on later polls if still unavailable. Invalid content is persisted as rejected/review and is not endlessly retried. Files are isolated so one failed import does not block later files. Imports retain their existing transaction and idempotency behavior. No processing-attempt migration was needed: final outcome/error remains in `source_artifact`, and per-attempt events are structured logs. A separate history table can be added only if durable retry timelines become an explicit requirement.

`WORKER_SHUTDOWN_TIMEOUT_MS` configures the database statement timeout and the wait before a safe-drain warning. SIGINT/SIGTERM stop scheduling polls and selecting new files; the current file operation is drained before closing the pool. The pool is kept open beyond the warning if an in-flight transaction has not settled, avoiding partial work. No automatic worker polling or retry schedule is applied to the source files themselves; they remain untouched.

### Phase 12 actual dataset verification

With the target verified as local `brightleaf_dev` (`postgres`, localhost:5432), the worker discovered exactly 150 OUTBOX files: 60 TLOG, 56 SHIFT, 28 EOD, 3 ACK, 1 REJ, and 2 PRICELIST. Existing persisted observations and calculations were recognized as completed: 144 supported files were skipped as unchanged. The six deferred ACK/REJ/PRICELIST artifacts were marked `NEEDS_REVIEW`; no ACK/REJ/price workflow was run. The cycle reported `selected=6`, `needsReview=6`, `deferred=6`, `repeated=144`, `failed=0`, `rejected=0`, and `processed=0` because all supported data was already present before this phase.

Before/after fingerprints were identical for 1,876 transaction calculations, 2,635 tax-calculation rows, 77 calculation issues, 56 SHIFT reports and all SHIFT/EOD child records. The source-file manifest over all 150 OUTBOX files matched exactly. Migration history remained 001–004; no migration was run. The worker startup and database check succeeded. On this Windows runner, a self-sent `SIGTERM` terminated Node before its handler emitted graceful-shutdown logs, and the execution terminal's Ctrl+C input was not observable. Graceful drain behavior is implemented and processor-stop behavior is covered by a unit test, but an OS-delivered graceful signal could not be confirmed in this environment.

Verification: worker suite **45 passed, 1 skipped** (Windows disallows symlink creation); API suite **30 passed, 3 skipped** (dedicated `TEST_DATABASE_URL` was absent). API and worker lint, typecheck, and production builds passed. The Node type-stripping experimental warning is emitted by the configured runtime. Root Corepack/pnpm invocation is unavailable in this shell because resolution through `C:\Users\hp` returns `EPERM`; equivalent installed workspace binaries and test commands were executed directly.

## Phase 11 implementation update: SHIFT/EOD summary persistence

Migration `apps/api/migrations/004_summary_persistence.sql` is applied to PostgreSQL in local `brightleaf_dev` and its stored checksum matches the file. The import service persists source-reported SHIFT XML/JSON and EOD XML/JSON observations without changing the original OUTBOX files or calculating reconciliations. All 84 pre-existing SHIFT/EOD source artifacts were matched by path, SHA-256 and metadata; 56 SHIFT and 28 EOD observations were inserted. No summary was rejected or conflicting. A second import inserted zero observations and reported all 84 unchanged.

### Observed source fields and mappings

- SHIFT XML and JSON provide store, business date, shift number, close timestamp, close state, tender/payment totals, gift-card load summaries, cash-drop summaries, exception summaries and cash float/count fields. JSON timestamps carry offsets; XML close timestamps are local time without an offset. The parser preserves the original timestamp text and stores only the supported corresponding local or offset-aware timestamp column. No SHIFT device or staff reference appears in the actual files; those optional source columns remain null.
- EOD XML and JSON provide store, business date, close timestamp/state, department totals, tax-group totals, tender/payment totals, gift-card load summaries, cash-drop and exception summaries, transaction count, and reported net sales/tax/gift-load/grand totals. The observed files do not provide an EOD device ID or report scope; no such value is fabricated.
- JSON monetary minor-unit fields are converted to exact decimal strings using integer arithmetic. Source numeric values, child-row payloads and full original source payload are retained. Quantities use exact decimal-compatible NUMERIC columns.
- `accountCharges` is optional. Its presence is distinguished from an omitted section. Account IDs and amounts are retained; the 43 charge rows in each family could not resolve to `business_account` because that master file was not imported. Those source artifacts are marked `NEEDS_REVIEW` with the unresolved-reference explanation.
- SHIFT/EOD cash-drop fields are hub report aggregates, not individual TLOG cash-drop events. They are persisted in the summary observation tables and are not inserted into or added to `cash_drop_detail`. No cash reconciliation is calculated.

### Persistence, replay and read API

The eight migration 004 tables are `shift_report_observation`, `shift_tender_total`, `shift_account_charge`, `eod_report_observation`, `eod_department_total`, `eod_tax_total`, `eod_tender_total`, and `eod_account_charge`. Parent rows retain source artifact, digest, state and raw payload. Child source ordinals preserve repeated types. Exact path/hash replay is unchanged/idempotent. A second payload for the same store/date/shift or store/date EOD is retained as a separate observation and both logical observations are flagged as conflicting; no values are overwritten. Imports run in one transaction under a summary-import advisory lock. File ordering follows the existing reader's filesystem modification-time order; business date always comes from parsed source content.

Worker commands: `pnpm --filter @brightleaf/worker import:shift`, `pnpm --filter @brightleaf/worker import:eod`, or `pnpm --filter @brightleaf/worker import:summaries`. Read-only API routes are `GET /api/connector/shifts`, `GET /api/connector/shifts/:reportId`, `GET /api/connector/eod`, and `GET /api/connector/eod/:reportId`. Lists accept store/date and pagination filters; details include normalized child data and source payload/provenance.

### Verified state and limits

At verification, the database contained 56 SHIFT observations, 28 EOD observations, 246 SHIFT tender rows, 43 SHIFT account-charge rows, 389 EOD department rows, 84 EOD tax rows, 133 EOD tender rows and 43 EOD account-charge rows. All summary records reference source artifacts and resolve to supplied stores. All have `FIRST_SEEN` observation state; no changed-content conflicts occurred in the supplied files. Twenty-nine SHIFT artifacts and 23 EOD artifacts are marked `NEEDS_REVIEW` because their business-account references are absent from the currently loaded account master. The prior TLOG `cash_drop_detail` remained at 31 records totaling `$4,050.00`.

Worker tests passed 39 with one host-permission skip for the symlink case; API tests passed 30 with three skips because no dedicated `TEST_DATABASE_URL` was configured. API/worker lint, typecheck and production builds passed. Read API smoke checks returned HTTP 200 for both lists, filtered lists and detail endpoints. Original summary files were rehashed before and after import and were unchanged. Account-charge references remain unresolved pending a separately authorized business-account import. This phase adds no reconciliation, dashboard, polling, inbox, price or AI behavior.

The following Phase 08 sections describe the earlier implementation slice and should be read as historical where they state that SHIFT/EOD persistence was not yet implemented.

## Phase 08 implementation update: TLOG transaction persistence (historical scope)

The plan below records the connector requirements and earlier implementation slices. The TLOG persistence work is implemented by worker parser/importer code and migration `apps/api/migrations/002_transaction_persistence.sql`; at the end of Phase 08 the scope was TLOG transaction data only. The Phase 11 update above supersedes earlier statements that SHIFT/EOD persistence was future work. No worker polling, dashboard integration, reconciliation calculations, price workflows, or AI processing are included in Phase 11.

The migration is applied to PostgreSQL 18.4 in `brightleaf_dev`; migrations 001 and 002 are both recorded with matching file checksums and no pending migration files. The importer was run against 60 existing TLOG `source_artifact` records after confirming each artifact path and SHA-256 matched the unchanged OUTBOX file. It inserted 1,876 physical transaction observations (1,872 first-seen logical outcomes and 4 same-payload replay outcomes), 4,937 lines, 2,654 tax details, 1,832 tenders, 18 gift-card loads, and 31 cash-drop details. It persisted 26 `NEEDS_REVIEW` findings, 0 rejected rows, and no conflicting payloads. An idempotent second run inserted no new artifacts or observations; all 60 artifacts and 1,876 transaction outcomes were unchanged.

### Implemented XML-to-table mapping

| Observed TLOG data | Persistence mapping |
|---|---|
| Source file | Existing `source_artifact` row identified by relative path + exact-byte SHA-256; every occurrence links through `artifact_id`. |
| Transaction attributes `seq`, `type`, `status`, `storeId`, `deviceId`, `staffId`, `shift`, `started`, `ended`, optional `originalSeq` | `transaction_observation` sequence/type/status and raw IDs; resolved store/device/staff IDs only when existing master rows match; shift; local timestamp fields; original sequence. The source record's stable locator is the transaction ordinal in that exact file. |
| Reported transaction amounts `net`, `tax`, optional gift-card-load total, and total | Nullable `NUMERIC(14,2)` fields in `transaction_observation`; values are source reports, not recalculated amounts. |
| Repeated `ItemLine` records | `transaction_line` with ordinal, item/variant/description/department/tax group, quantity `NUMERIC(14,3)`, unit and line amount `NUMERIC(14,2)`, raw line status (including VOID), and source XML JSON. No item FK exists. |
| `Tax` records | `transaction_tax`, exact taxable and tax amounts and raw source payload. |
| `Tender` records | `transaction_tender`, tender order/type, signed exact amount, raw account ID, and optional resolved business account reference. A GIFT tender remains payment data. |
| Gift card `LOAD` records | `gift_card_load`, action, optional card last four digits, amount and payload; distinct from taxable sales lines and tenders. |
| `CashDrop` | `cash_drop_detail`, exact amount, observed OK/CANCELLED status and optional envelope. |
| Invalid transaction rows, unresolved references, and repeated/conflicting sequence findings | `transaction_import_issue` with artifact, locator, issue type, human-readable reason, payload digest and original source subtree. Valid sibling transactions still persist in the same transaction unless a database failure aborts the batch. |

Every financial amount uses PostgreSQL `NUMERIC(14,2)` and quantity uses `NUMERIC(14,3)`. No floating-point amount type is used. TLOG timestamps have no supplied offset and are stored as `TIMESTAMP WITHOUT TIME ZONE`. Cancelled transactions and VOID lines are retained as source evidence; this importer does not calculate sales. Downstream calculations must exclude cancelled transactions and VOID lines, keep refund signs, exclude gift-card loads from net sales/tax, and include deposits and bag fees as net sales when represented by source lines.

Duplicate handling uses `(artifact_id,record_locator)` to make a physical source occurrence idempotent, while `(raw_store_id,source_seq)` stays non-unique. Different payloads for the same store/sequence are preserved as `CONFLICTING_PAYLOAD`, flagged for review, and never overwrite one another. An exact file replay adds no new observations. Identical sequence payloads in different files remain separate observations and are marked as identical replays.

### Dataset discrepancy and limitations

Earlier Phase 02 prose stated that repeated sequence 101026 had conflicting content. Reinspection of both actual XML subtrees during this implementation found identical content for 101026; sequences 101023, 101024, and 101025 are also repeated with identical payloads. The database therefore has four two-occurrence groups and zero actual conflicts in the supplied files. Synthetic unit coverage verifies distinct-payload conflict retention. The importer does not persist unsupported JSON TLOG, SHIFT/EOD reports, ACK/REJ workflows, or catalog snapshots. There is no item master table, and account resolution can remain null while `business_account` is empty. No reconciliation calculations or worker polling were started.

### Verification and database result

- Database identity verified before migration and import: `brightleaf_dev`, user `postgres`, host `localhost`, port `5432`, PostgreSQL 18.4.
- Migration 002 applied through the existing migration runner only after confirming migration 001 checksum, source artifact/hash matches, and absence of the seven new tables. Both migration checksums match current files; no pending SQL migration is present.
- Import totals are recorded above. A first import attempt encountered a NOT NULL error from a camelCase-to-snake_case SQL record mapping; the single SQL transaction rolled back completely. The mapping was corrected and the import then succeeded. A later idempotent rerun persisted review warnings for repeated sequences without creating duplicate observations.
- Worker tests: 23 passed, 1 skipped, 0 failed (Windows host did not allow creating a symlink for one reader test). API tests: 24 passed, 3 PostgreSQL integration tests skipped because `TEST_DATABASE_URL` is not configured, 0 failed. Tests did not use `DATABASE_URL`.
- Worker/API lint, typecheck, and production builds passed. Direct development-database migration/import was separately verified; it is not represented as an automated test.
- Original OUTBOX TLOG source file names and SHA-256 values still match their existing source-artifact rows after import. The importer only reads source files.

## Transaction calculation implementation update

Transaction-level calculations are implemented separately from TLOG source observations in migration `003_transaction_calculations.sql` (`transaction_calculation`, `transaction_tax_calculation`, and `transaction_calculation_issue`). The shared rules are versioned as `tlog-rules-v1`; the worker command `pnpm --filter @brightleaf/worker calculate:tlog` is explicit, and the read-only API route is `GET /api/transactions/:observationId/calculation`. Automatic polling and other file categories remain outside this implementation.

Money is parsed from source decimal strings into signed integer cents (`BigInt`), including transaction-level half-up tax rounding. Source reported amounts remain separate from calculated amounts. The calculation excludes cancelled, non-sale, replayed, and conflicting observations; omits VOID lines; includes signed completed refunds; keeps gift-card loads outside net sales/tax; treats GIFT as a tender; and includes eligible department 50/51 lines. Unknown tax groups or incomplete arithmetic remain reviewable instead of guessed. A source-confirmed gift-card-only SALE with no item lines, zero reported net/tax, and a positive load is represented with zero net/tax and a separate load amount.

The verified development run contains 1,876 calculation rows: 1,799 calculated, 20 needing review, 10 cancelled exclusions, 43 non-sale exclusions, 4 identical replay exclusions, and 0 conflicts. Included totals are net sales $21,620.95, tax $1,361.08, loads $1,100.00, and grand/tender total $24,082.03. Example: BL01 sequence 100005 calculated net $9.00, T2 tax $0.86 from a $9.00 base, total $9.86, matching its $9.86 tender. Unit tests cover refunds, cancellation, VOID, gift-card-only sales/loads, GIFT tender, fee departments, rounding, unsupported tax data, duplicates/conflicts, and idempotent service behavior. See [database-schema-design.md](../database-schema-design.md) for table contracts and verification details.

## Purpose and scope

This plan covers only the **Store Data Connector**. It describes how the platform can read hub OUTBOX files safely, validate supported file structures and master references, record file-level outcomes, and expose those outcomes through the existing Connector module.

### Earlier implementation slice: safe reader, replay order, and parsing

That earlier slice provided a reusable read-only OUTBOX reader, deterministic replay ordering by captured filesystem `mtime`, and structural parsers for observed formats. The current implementation now also persists parsed TLOG transactions as detailed above; the reader still does not modify source files.

The connector does not write to `outbox/` or `inbox/`, move or rename source files, calculate reconciliations, update catalog prices, process invoice images, call an AI provider, or persist SHIFT/EOD reports. ACK and REJ files remain file-level inputs in this phase; item-level price-change workflows remain outside scope.

Labels used below:

- **Observed** — confirmed in the supplied files.
- **Specification** — stated in the available exchange-format revision 2.1-r7 excerpt.
- **Plan** — proposed implementation behavior, not a hub protocol rule.
- **Open** — requires a decision or additional contract evidence.

## Current project baseline

- The API has Express, Zod, a `pg` pool, parameterized SQL conventions, structured logging, centralized errors, and the existing health/version and Connector API routes.
- The worker has standalone safe-reader/parser code plus a manual TLOG transaction importer. No polling loop is started by the importer.
- Migrations 001 and 002 currently provide the foundation/master tables and TLOG persistence tables. Migration 002 does not create `artifact_processing_attempt`; no worker polling or attempt-history table exists.
- The Phase 01–03 planning documents predate the Phase 07/08 backend work. Statements there that the API has no database connection or that no schema has been installed are historical.
- The worker-to-PostgreSQL path is consistent with the existing architecture diagram. The worker should use `DATABASE_URL` and `pg` directly through a worker-scoped pool/repository; it should not import private files from `apps/api` or create a new internal HTTP write endpoint without an approved security boundary.

## Actual input evidence inspected

### OUTBOX inventory and structures

**Observed:** `data/source/outbox/` contains 150 files: 123 XML and 27 JSON. Each file has a distinct SHA-256 digest. All 123 XML files and all 27 JSON files parse successfully. No malformed source file was observed.

| File family | Observed files | Observed top-level structure |
|---|---:|---|
| TLOG XML | 60 | `TransactionLog`; attributes include `formatVersion`, `storeId`, `businessDate`, `batchSeq`, `created`, `recordCount`; repeated `Transaction` children. Observed types are SALE, REFUND, NO_SALE, CASH_DROP; statuses are COMPLETED/CANCELLED. |
| SHIFT XML | 38 | `ShiftClose`; `storeId`, `businessDate`, `shiftNo`, `closed`, `formatVersion`; `Cash`, `CashDrops`, `Exceptions`, `GiftCards`, `Tenders`; `AccountCharges` is present in some files and absent in others. |
| SHIFT JSON | 18 | `schema`, `store`, `businessDay`, `shiftNo`, `closedAt`, `cash`, `cashDrops`, `exceptions`, `giftCards`, `payments`; optional `accountCharges`. Observed schema is `shift/3.0`. |
| EOD XML | 19 | `EndOfDay`; `storeId`, `businessDate`, `closed`, `formatVersion`; `CashDrops`, `Departments`, `Exceptions`, `GiftCards`, `Taxes`, `Tenders`, `Totals`; `AccountCharges` is optional in the observed files. |
| EOD JSON | 9 | `schema`, `store`, `businessDay`, `closedAt`, `cashDrops`, `departments`, `exceptions`, `giftCards`, `payments`, `taxes`, `totals`; optional `accountCharges`. Observed schema is `endofday/3.0`. |
| ACK XML | 3 | `ChangeAck`; attributes include `changeId`, `processed`, `result`, `storeId`; `ItemResult` children. |
| REJ XML | 1 | `ChangeReject`; attributes include `changeId`, `errorCode`, `message`, `processed`, `storeId`; no child elements observed. |
| PRICELIST XML | 2 | `PriceList`; `exported`, `formatVersion`, `storeId`; `Departments`, `Items`, `TaxGroups`. |

The distribution totals are 60 TLOG, 56 SHIFT, 28 EOD, 3 ACK, 1 REJ, and 2 PRICELIST. There are no JSON TLOG files in the supplied corpus. The excerpt says software 3.x can write JSON transaction logs, but the available files do not provide a full TLOG JSON example/schema. Do not implement a guessed JSON TLOG decoder; request a formal schema or representative file before enabling that format.

**Observed data variations that matter to parsing:** `accountCharges` is omitted in 8 of 18 SHIFT JSON files and 1 of 9 EOD JSON files, as well as omitted in some XML summaries. Omission must not be silently rewritten as an explicit zero or empty collection. TLOG sequence IDs 101023–101026 repeat between batches 32 and 33. An earlier analysis reported sequence 101026 as conflicting; direct comparison of the actual XML subtrees in this phase found all four repeated pairs identical. `TLOG_BL01_000035.xml` is a delayed-write candidate by 9h22m06s, but the specification defines no late threshold. Header/event timestamp ordering differs in 18 TLOG files by up to about 2m03s.

### Master files

**Observed:** `data/source/master/` contains `stores.csv` (2 rows), `devices.csv` (6 rows), and `staff.csv` (6 rows). Their exact headers are:

- `stores.csv`: `store_id,store_name,address,city,state,timezone`
- `devices.csv`: `store_id,device_id,device_type,display_name`; observed device types are `COUNTER` and `SELF_CHECKOUT`.
- `staff.csv`: `store_id,staff_id,name,role`

The `data/source/business_accounts.csv` file is separate from `master/`; account-reference import is not part of this connector plan. Known store/device/staff identifiers are store-scoped where applicable. Device R9 occurs in two TLOG events but is absent from the device master. The specification defines staff ID `0` as the unattended self-checkout marker; it should not be looked up as a normal staff row.

## Proposed processing flow

```mermaid
flowchart TD
    M[Read-only stores, devices, staff CSV bootstrap] --> R[Reference tables ready]
    O[Configured OUTBOX directory] --> D[Poll and enumerate finalized regular files]
    D --> S[Read stable bytes without exclusive lock]
    S --> H[Compute SHA-256 and byte length]
    H --> P[Classify filename and parse supported version]
    R --> V[Validate store, device and staff references]
    P --> V
    V --> I[Persist source_artifact metadata in one SQL transaction]
    I --> A[API reads connector artifact status]
    A --> U[Existing Store Data / Connector screen]
```

1. **Configuration and startup.** Add validated worker configuration for the OUTBOX root and scan interval. The local development default can point to `data/source/outbox`; deployment must configure the actual store-share mount. Do not infer the interval from the specification's 30-second *hub INBOX* polling interval; it does not specify the platform's OUTBOX scan cadence. Reject missing/out-of-root paths at startup without scanning a fallback directory.
2. **Master reference bootstrap.** Before resolving references, load the three supplied store/device/staff CSVs into the already existing master tables. This is required because the migration creates empty tables and has no seed/import code. Read the files in place; record their source metadata in `source_artifact` with a documented internal master category and relative paths. Use one controlled database transaction. The multi-store master artifacts have no single resolved store, so leave their `resolved_store_id` null. Insert store rows before store-dependent device/staff rows; link each master row to its source artifact. Since the master tables have no effective-date history, identical re-imports are no-ops and a changed row for an existing key must be surfaced for review, not silently overwritten. Do not import `business_accounts.csv` in this connector slice.
3. **Safe enumeration.** Poll using `readdir`/`stat`, not a watcher that assumes a write has completed. Inspect regular files directly under the configured OUTBOX root; ignore directories and symlinks/reparse entries. Resolve candidate paths and confirm they remain beneath the configured root. Do not open files exclusively, lock them, rename them, or delete them. The specification's `.tmp` rule concerns files written to INBOX; if a `.tmp` entry appears in OUTBOX, defer it as an incomplete candidate as a local safety precaution, not as a stated OUTBOX contract.
4. **Stable read and identity.** Read each candidate into one byte buffer, compute SHA-256 over those exact bytes, and derive `byte_length` from the buffer. Compare file metadata before and after reading; if it changed, do not parse/persist that snapshot and retry on a later scan. Parse and hash the same bytes to avoid a hash/parse race. Use a canonical relative path under the configured data root (for example `outbox/TLOG_BL01_000001.xml`), never an absolute machine path.
5. **Classification and parsing.** Recognize the observed filename families and match filename prefix/extension to the actual document root/schema. JSON parsing uses Node's JSON parser; existing Zod can validate normalized, version-specific structures. XML parsing needs a dedicated safe XML parser: the worker reader uses Saxes with DTD declarations rejected. The API master-data bootstrap uses the maintained `csv-parse` package for quoted CSV fields and does not split on commas.
6. **Version and field policy.** The parser supports observed TLOG XML, SHIFT/EOD XML and JSON, ACK/REJ XML, and PRICELIST XML structures. Phase 08 persistence currently covers TLOG XML transactions only. JSON TLOG remains unsupported pending contract evidence; do not guess its fields. For extra fields in known versions, preserve the original file and do not interpret unknown values; strict reject-versus-tolerant behavior needs a contract decision.
7. **Reference validation.** Resolve raw store IDs against `store`; resolve TLOG device and staff IDs against composite `(store_id,id)` master keys. Raw IDs remain stored when unresolved. A missing device/staff row creates a review issue without discarding otherwise parseable data. R9 remains unresolved; `staff=0` remains the documented unattended marker and is not looked up as an employee.
8. **Duplicate detection.** File identity is `(relative_path,sha256)`. Transaction occurrence identity is `(artifact_id,record_locator)`; raw store/sequence is indexed but non-unique. The implemented importer keeps exact replays idempotent, stores identical sequence occurrences separately, and persists distinct payload conflicts without overwrite. It flags affected occurrences for review. The actual supplied pairs for sequence 101023–101026 are identical; the previously reported 101026 conflict was not reproduced from the source files.
9. **Persistence (Phase 08 snapshot).** The worker-scoped `pg` repository parses and stores TLOG transaction observations and normalized child rows in one transaction, alongside source-artifact outcomes and issues. SHIFT/EOD persistence was not yet implemented at that point; see the completed Phase 11 update at the top of this document. ACK item outcomes and price-list snapshots remain outside these connector persistence phases.
10. **API visibility.** Add read-only connector routes in the existing API controller/service/repository pattern. A minimal proposal is `GET /api/connector/files` with validated pagination and filters for store, category, business date, and parse status, plus `GET /api/connector/files/:artifactId` for metadata and the safe human-readable `parse_error`. Return `observed_at`, file name, relative path, type/schema, records only if that value is derived in memory, and resolved store name when available. Do not expose absolute paths, raw database errors, secrets, or file contents. Keep all result interpretation within the current Connector module.

## Metadata mapping to the current schema

The table mapping below describes file-level artifact metadata. TLOG transaction persistence is described in the implementation update at the top of this document.

| `source_artifact` column | Proposed source/mapping |
|---|---|
| `relative_path`, `file_name` | Stable path relative to the configured source root, and original basename. |
| `category`, `format` | Recognized filename family (`TLOG`, `SHIFT`, `EOD`, `ACK`, `REJ`, `PRICELIST`; internal `MASTER` for reference CSVs) and file format (`XML`, `JSON`, `CSV`). These are application classifications, not extra hub fields. |
| `schema_version` | XML `formatVersion` or JSON `schema` exactly as supplied; null when the source file has no such field. |
| `raw_store_id`, `resolved_store_id` | Raw store value from the document; resolved FK only when that value matches a seeded `store` row. Cross-check the filename but do not silently select one value if header and filename disagree. |
| `business_date`, `batch_seq` | TLOG/SHIFT/EOD business-date fields and TLOG `batchSeq` only. Do not infer business date from filename or filesystem timestamps; do not confuse `batchSeq` with transaction `seq`. |
| `source_created_at` | Populate only for a source timestamp whose creation/export semantics are approved. Do not put SHIFT/EOD close time or ACK/REJ processed time in this column merely because it is a timestamp. |
| `observed_at` | Database default time the artifact metadata is first recorded. |
| `sha256`, `byte_length` | Digest of exact source bytes as 32-byte `BYTEA`, and byte-buffer length. |
| `parse_status`, `parse_error` | Internal connector outcome and concise, safe reason. Proposed internal outcomes are `READ_SUCCESSFULLY`, `NEEDS_REVIEW`, `REPEATED_FILE`, and `REJECTED`; they are not hub result values or new exchange rules. Keep the UI's existing English labels as a presentation mapping. |

The master tables used for bootstrap/reference checks are:

- `store(store_id, name, address, city, state, timezone_name, source_artifact_id, created_at)`
- `device(store_id, device_id, device_type, display_name, source_artifact_id)`
- `staff(store_id, staff_id, display_name, role, source_artifact_id)`

`source_artifact` has no parser version, worker heartbeat, attempt history, or structured validation finding relation. `parse_status` and `parse_error` represent the latest file-level assessment only. Avoid adding those concepts as hidden JSON or undocumented fields in this phase.

## Error handling, retries, and worker lifecycle

- **Readable malformed XML/JSON/CSV:** hash the original bytes, retain a source-artifact row with a failed/rejected internal outcome and a concise parse reason. Do not rewrite or “repair” the file.
- **Unknown filename family, unsupported extension/version, or unconfirmed JSON TLOG shape:** preserve metadata if bytes are readable; show an unsupported/review outcome with the reason. Do not claim the hub rejected the file.
- **Unknown store/device/staff:** keep raw source IDs and file bytes; report unresolved references. Do not invent master rows from transaction content.
- **Late/chronology differences:** retain documented source timestamps when their semantics are clear and `observed_at`; do not use filesystem mtime to set business date or apply an invented lateness cutoff. The observed 9h22m06s delay is not by itself a rejection rule.
- **Unreadable/unstable file:** retry transient read failures on a later poll with bounded backoff and log a safe error. If bytes cannot be read, the required digest cannot be produced and `source_artifact.sha256` is non-nullable, so no artifact row can be persisted. This condition is currently visible only in worker logs; operator-visible durable status needs a future approved schema/monitoring decision.
- **Transient database failure:** leave OUTBOX untouched, keep the worker alive if safe, retry the scan with bounded backoff, and rely on `(relative_path, sha256)` uniqueness to prevent duplicate rows after a committed insert. Never use `DATABASE_URL` to run database tests; integration tests use a separate dedicated test database.
- **Completed parse retry:** skip unchanged path/hash rows. There is no `artifact_processing_attempt` table in the current migration, so the API cannot show a retry timeline. Any future reprocessing should be an explicit implementation policy and replace only the latest parse assessment without altering source bytes/hash/path.
- **Worker polling:** use a single non-overlapping scan loop; do not start a second poll while the prior one is active. On SIGINT/SIGTERM stop scheduling, await the active scan/transaction, close the database pool, and then exit. If multi-instance deployment is later required, add a distinct worker coordination lock rather than reusing the migration lock; the initial plan assumes one active worker.

## Unit and integration test plan

### Unit tests

- Parse every supplied format/version family using read-only fixtures; assert observed roots, fields, record counts, optional `accountCharges` omission, and supported/unsupported classification.
- Confirm the parser never changes source bytes. Tests use in-memory fixtures or copies in a test temp directory; they do not write under `data/source/`.
- Cover malformed XML/JSON/CSV, unsupported filename/extension/version, filename/header store mismatch, missing known references, R9, and staff marker `0`.
- Cover SHA-256 byte correctness, exact path/hash repeat, same hash at another path, same path with changed bytes, and repeated/conflicting TLOG sequences including 101026. Assert both occurrences are retained and no canonical record is selected.
- Cover path traversal, symlinks/reparse points, directories, `.tmp` deferral, files that change during reading, and bounded retry behavior.
- Cover worker no-overlap behavior and shutdown waiting for an active poll.
- Cover API validation, filtering, pagination, empty results, safe error responses, and that list/detail queries are read-only.

### PostgreSQL integration tests

- Use only a dedicated `TEST_DATABASE_URL`; reject the test run if it resolves to `brightleaf_dev` or another configured development database. Reuse the existing isolated-schema test pattern only after checking the test database identity.
- Verify master bootstrap and foreign-key resolution, artifact persistence, 32-byte hashes, duplicate idempotency, same-path changed-content preservation, status/error persistence, and API repository queries.
- Do not run migrations from connector tests; provision the isolated test schema from the already-approved test setup or a fixture. Cleanup must be confined to that unique test schema.
- If `TEST_DATABASE_URL` is absent, report PostgreSQL integration tests as skipped rather than pointing tests at `DATABASE_URL`.

## Implementation sequence and acceptance gates

1. **Reader/parser slice (implemented):** discover regular files, reject path escapes and links, read stable bytes, hash and parse the same buffer, retain captured `mtime`, and replay oldest-first with a relative-path tie-break.
2. **Next: decide integration boundary:** review the existing broader Connector worker/API code and decide whether to replace or adapt it to call this standalone reader. Do not run that path as part of reader tests.
3. **Later work at the Phase 08 checkpoint:** SHIFT/EOD persistence, polling/retry policy, and transaction status API/UI integration needed separate safety and acceptance checks. SHIFT/EOD persistence is now completed as documented in the Phase 11 update; automatic polling remains future work. The three-file master-reference bootstrap and TLOG transaction persistence are implemented as described in the sections above and below.
4. **Reader-slice gate (historical):** reader tests used temporary copies; that reader-only check did not connect to the database or execute migrations. Current TLOG persistence verification and development-database changes are reported at the top of this document.

## Open questions and blockers

1. **JSON TLOG:** the excerpt states JSON TLOG exists but the supplied dataset contains no JSON TLOG example and does not expose the full field map. Obtain a representative file or full contract before implementing that decoder.
2. **Parser dependencies:** the worker XML reader uses Saxes with DTD declarations rejected, and the API master bootstrap uses `csv-parse`. Do not add a second parser or use guessed regex parsing without a demonstrated need.
3. **Outbox access:** local path and production share/mount, permissions, outage handling, scan interval, and whether files can change in-place are not specified. The platform must retain read-only access.
4. **Master bootstrap and updates:** the three CSV files are imported by the explicit master-data command described below. Decide who resolves later changed/conflicting master snapshots; the existing schema has no effective-date history, and this importer deliberately does not overwrite differences.
5. **Timestamp mapping and late status:** XML/JSON fields include creation, close, export, and processing times with different meanings; XML v2 timezone and any late threshold are unresolved. Do not coerce these into one meaning or reject files by age.
6. **Durable findings:** TLOG event-level status and structured transaction import findings are now retained in `transaction_observation` and `transaction_import_issue`. There is still no processing-attempt history, durable worker heartbeat, or API endpoint exposing transaction details. These require future scoped work.
7. **Unknown/additional fields:** the formal XML/JSON schemas and extension policy are incomplete. Decide whether unknown fields in a known version are informational or require review; preserve source files and never infer undocumented semantics.

Until these points are resolved, connector behavior must stay conservative: preserve the source, record what can be established at file level, and make uncertainty visible rather than silently repairing or discarding evidence.

## Master-data bootstrap implementation

The API has an explicit, manually invoked import command for the three assignment master CSVs. It uses the existing schema and does not run migrations. The worker TLOG importer is a separate manual command; neither command starts connector polling or adds transaction detail API endpoints.

### CSV-to-table mappings

| Source | CSV columns | Existing table columns |
|---|---|---|
| `master/stores.csv` | `store_id`, `store_name`, `address`, `city`, `state`, `timezone` | `store.store_id`, `name`, `address`, `city`, `state`, `timezone_name` |
| `master/devices.csv` | `store_id`, `device_id`, `device_type`, `display_name` | `device.store_id`, `device_id`, `device_type`, `display_name` |
| `master/staff.csv` | `store_id`, `staff_id`, `name`, `role` | `staff.store_id`, `staff_id`, `display_name`, `role` |

Each table row receives the matching `source_artifact_id`. The importer records one source artifact per CSV in the existing `source_artifact` table, using relative paths `master/<file>`, categories `MASTER_STORES`, `MASTER_DEVICES`, and `MASTER_STAFF`, format `CSV`, SHA-256 of the exact bytes, and byte length. Since each file covers multiple stores, `resolved_store_id` remains unset. `business_accounts.csv` is intentionally excluded.

### Import behavior and safety

The command parses CSV with `csv-parse`, verifies the exact expected headers, checks that each input is a stable regular file, and validates required identifiers, identifier lengths, the existing `device_type` check values, and store references. Blank optional columns map to SQL `NULL`. Stores are considered before devices and staff. The natural keys are `store_id`, `(store_id, device_id)`, and `(store_id, staff_id)`, matching the existing primary keys.

The importer is transactional across all three files and their source-artifact metadata. An unchanged key/value row is reported as unchanged. An identical duplicate source row is reported as rejected; duplicate source rows with different values are reported as conflicts and none of those rows is inserted. Existing rows whose values differ from the CSV are reported as conflicts and are not overwritten. Invalid rows and unknown store references are reported as rejected while other valid rows may be imported. A header/schema mismatch or database failure aborts the transaction. Repeating the same files uses the source path/hash uniqueness and table natural keys, so it does not create duplicates.

Manual invocation from the API workspace: `pnpm --filter @brightleaf/api import:master-data`. This command writes to the database configured for that explicit invocation; it is not run automatically on API or worker startup. Review its report before using it against a configured database. Automated tests use temporary copies and an in-memory transaction repository; PostgreSQL integration tests require only a separate `TEST_DATABASE_URL`, never `DATABASE_URL`.

### Verification and remaining work

The source fixtures contain 2 stores, 6 devices, and 6 staff records. The unit suite covers those actual files, repeated import, missing required values, unsupported device types, unknown stores, duplicate/conflicting input keys, conflicting existing rows, schema mismatch, and transaction rollback (including the SQL repository's rollback/release calls). The master-import unit tests passed (9/9) using temporary copies and a fake SQL client; they did not connect to PostgreSQL. The full API suite passed 23 tests, skipped 3 PostgreSQL integration tests because `TEST_DATABASE_URL` was absent, and had 0 failures. API lint, typecheck, and production build passed. The PostgreSQL integration tests were not run because no dedicated test database was configured.

The master bootstrap does not implement worker polling, transaction status APIs, business-account import, or source-file modification. TLOG transaction persistence is described in the Phase 08 update above.

## Current slice implementation status

The reusable reader and mtime ordering are in `apps/worker/src/connector/outbox-reader.ts` and `ordering.ts`. The reader examines only the configured directory's direct entries, excludes symbolic links and non-regular entries, defers `.tmp` names, opens files read-only, captures metadata before/after, and reports unstable snapshots or per-file filesystem failures separately from parse outcomes. It calculates SHA-256 and calls the parser with the same byte buffer. Results are ordered by the original discovery `mtime` and binary relative-path order for ties.

Parsers cover TLOG XML, SHIFT XML/JSON, EOD XML/JSON, ACK XML, REJ XML, and PRICELIST XML. JSON TLOG is rejected as unsupported because no complete schema was supplied. XML uses Saxes with DTD declarations rejected; JSON validates the observed top-level structures and permits omitted `accountCharges`. Parser outcomes are limited to `READ_SUCCESSFULLY`, `NEEDS_REVIEW`, and `REJECTED`. This slice does not emit `REPEATED_FILE` because it has no persistence or duplicate history.

The tests copy representative actual files into temporary directories and cover parsing, buffer/hash identity, mtime order and ties, unstable reads, missing/unreadable paths, unsupported files, traversal entries, and symbolic links when the host permits creating them. The original `data/source/` tree is only read during tests. The reader itself does not call API/database code; the required API package tests exercise existing routes with a mocked pool, while PostgreSQL tests are skipped without a dedicated test URL. No migration, master import, or worker polling is used by this slice.

Reader-only limits: discovery is one directory level; `.tmp` files are deferred; source mtime is for replay ordering only and is never converted to business time; no late threshold is applied; and filesystem error details remain transient reader results. Transaction duplicate detection is implemented separately by the importer. Reparse-point exclusion is verified via the host's symbolic-link behavior; the test skips if Windows does not allow creating a symlink.

### Earlier reader-slice verification results (historical)

- Worker tests: 18 passed, 1 skipped, 0 failed. The symbolic-link test was skipped because this Windows environment does not permit creating a symlink.
- API tests: 14 passed, 3 PostgreSQL integration tests skipped, 0 failed. No database connection was attempted.
- API and worker lint, typecheck, and build commands passed.
- Representative temporary copies of all eight observed XML/JSON format families parsed successfully.
- The source tree contained 163 files before and after. A combined inventory over relative paths, SHA-256 hashes, and UTC modification-time ticks matched exactly; `data/source/inbox/` remained empty.
- These earlier reader-slice checks did not execute a migration or change a database; Phase 08 TLOG migration/import results are documented above.

## Phase 15 price-list connector integration

The worker now parses and persists the supplied PRICELIST v2.1 structure and supported ACK/REJ responses. PRICELIST sections are mapped from the observed XML elements only; source prices and tax rates remain exact decimal strings until PostgreSQL `NUMERIC` storage. A snapshot is attached to its immutable source artifact. Replays are detected by file path and SHA-256, and byte-identical files at a different path do not create duplicate snapshots.

ACK and REJ responses are matched using their observed `(storeId, changeId)` identity. The original response artifact and structured XML payload are retained. Unknown historical references are stored as response-only batches marked `NEEDS_REVIEW`, with source request fields left null. A duplicate identical response is idempotent; a different later response moves the existing change to review and does not replace its first response evidence. Matched APPLIED results can update a submitted draft; a generated file alone never marks an item applied.

The API provides Price Management listing, status totals, latest catalog selection, details, draft creation and submission. Submission emits the spec's one-item `update` ChangeFile fields, into a separately configurable `BRIGHTLEAF_INBOX_DIR` (default `data/runtime/inbox`). The writer validates the generated form, uses a temporary file and atomic no-overwrite publication, and stores its path, SHA-256 and submission time. `data/source` is rejected as an output directory.

Remaining contract limits: the supplied excerpt does not define the ChangeFile filename pattern or timezone semantics for its timestamp. The implementation uses `CHANGE_<storeId>_<changeId>.xml` and a UTC timestamp formatted like the sample; confirm these conventions with the hub before production use. Draft authoring currently supports one-item `update` operations only. The provided historical ACK/REJ files have no matching submitted request in this project, so their results are preserved as review-required rather than represented as outcomes of a fabricated request.
