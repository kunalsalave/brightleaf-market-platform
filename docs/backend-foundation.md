# Backend and PostgreSQL Foundation

## Scope

Phase 07 established the API and database foundation. Later connector phases add TLOG persistence and calculations, plus SHIFT/EOD summary persistence. The worker does not implement reconciliation, price-change export/ACK/REJ business workflows, invoice extraction, AI calls, or authentication.

## Backend architecture

`apps/api` is a TypeScript/Express application with separate responsibilities:

- `config/` validates environment settings with Zod and selects the test database only when `NODE_ENV=test`.
- `database/` owns the PostgreSQL pool, connectivity check, migration runner, and migration commands.
- `routes/` maps the `/api` system routes and applies Zod request validation.
- `controllers/` turns system service results into HTTP status codes and the shared response shape.
- `services/` contains the small health-check orchestration for this phase.
- `repositories/` contains parameterized database access. The health check executes `SELECT 1`.
- `middlewares/` provides CORS, request logging, validation, not-found handling, and centralized safe errors.
- `utils/` contains the structured JSON logger and typed API error.
- `migrations/` contains ordered raw SQL migration files.

The API does not log request bodies, query strings, credentials, stack traces, or database error messages. Pool errors and failed health checks log only safe error codes/types. CORS permits only origins listed in `CORS_ORIGINS`.

`apps/worker` validates its database URL, OUTBOX and master-data paths, polling/retry/batch/shutdown settings, name, runtime and log level. It bootstraps stores/devices/staff, polls through the safe OUTBOX reader, routes supported TLOG XML and SHIFT/EOD XML/JSON to their existing import services, and calculates only missing TLOG calculations. It defers ACK/REJ/PRICELIST workflows. It does not change source files.

## Database connection flow

1. Copy `.env.example` to the ignored local `.env` file and set a private PostgreSQL connection URL.
2. API startup validates its environment, creates a bounded `pg` connection pool, and runs `SELECT 1` before opening the HTTP listener. Startup stops with a safe error if the database is unavailable.
3. `/api/health` checks the database again so it can report a later outage. It returns HTTP 200 when connected or 503 when unavailable.
4. API repositories use `pg` and raw parameterized SQL. No ORM is used.
5. On SIGINT/SIGTERM the API closes its HTTP listener and drains the pool. The worker stops scheduling scans and accepting new files, drains the current safe database operation, then closes its pool. If the configured shutdown target is exceeded, it logs and waits for the operation rather than closing a pool during an active transaction.

When `NODE_ENV=test`, the API requires `TEST_DATABASE_URL`; it never falls back to `DATABASE_URL`. Database integration tests create a unique schema in that dedicated test database, run checks there, and remove the schema. Do not point `TEST_DATABASE_URL` at a database with data that must be retained.

## Initial migration

`apps/api/migrations/001_foundation_master_data.sql` creates:

- `source_artifact` for immutable source-file metadata and parse outcomes.
- `store` for the documented store identifiers and display/location metadata.
- `device` and `staff`, each with store-scoped composite primary keys.
- `business_account` for the documented account snapshot and exact `NUMERIC(14,2)` credit limits.
- Indexes for source-artifact store/date and category/time lookups.

Money uses PostgreSQL `NUMERIC`; there are no `FLOAT` or `REAL` monetary columns. Identifiers retain their documented text forms. Unknown source store references can remain raw/unresolved. The cyclic optional store/source-artifact provenance references are created with explicit foreign keys. The migration does not insert rows or create transaction, reconciliation, catalog, invoice, or assistant tables.

The runner creates the infrastructure table `brightleaf_schema_migrations`. It orders versioned SQL files, takes a PostgreSQL advisory lock, records a SHA-256 checksum for each migration, wraps each migration and ledger insert in a transaction, and skips already applied versions. If an applied migration file is edited, the runner fails instead of silently accepting schema drift. The connector does not require another migration.

## Store Data Connector

The worker reads only regular files directly inside `CONNECTOR_OUTBOX_DIRECTORY`. It skips symbolic links, directories, and names ending in `.tmp`; reads bytes without locking or changing the files; hashes those bytes with SHA-256; and uses the existing unique `(relative_path, sha256)` key for safe retries. Identical bytes at a different path are recorded as repeated content. A changed file at the same path is kept as a separate source-artifact record.

Master data is bootstrapped from `stores.csv`, `devices.csv`, and `staff.csv` in `CONNECTOR_MASTER_DIRECTORY` into the existing master tables. Exact unchanged re-reads are idempotent. A different master value for an existing key stops that bootstrap and requires review; the worker does not silently overwrite it. `business_accounts.csv` is not loaded by this connector.

Strict XML parsing supports TLOG, SHIFT, EOD, ACK, REJ, and PRICELIST file families. JSON support is limited to observed `shift/3.0` and `endofday/3.0` summary schemas. JSON TLOG is rejected because the available excerpt does not define its full shape. Master references are checked against loaded store/device/staff tables; staff ID `0` is treated as the documented unattended marker. Unknown references are saved with a review status.

The current schema stores file metadata and final parse status in `source_artifact`, physical TLOG observations and transaction details in migration 002 tables, derived TLOG calculations in migration 003, and SHIFT/EOD report observations and child totals in migration 004. Processing attempts are logged but not retained in a separate history table. The existing Connector file list/detail endpoints expose final source-artifact status. Read-only summary endpoints expose SHIFT/EOD lists and details.

Connector environment settings (paths are resolved from the worker process directory):

```env
CONNECTOR_OUTBOX_DIRECTORY=../../data/source/outbox
CONNECTOR_MASTER_DIRECTORY=../../data/source/master
CONNECTOR_POLL_INTERVAL_MS=60000
CONNECTOR_MAX_RETRY_ATTEMPTS=3
CONNECTOR_RETRY_DELAY_MS=1000
CONNECTOR_BATCH_PROCESSING_LIMIT=100
WORKER_SHUTDOWN_TIMEOUT_MS=15000
```

Starting the worker validates PostgreSQL, performs the idempotent store/device/staff bootstrap, then starts an immediate OUTBOX processing cycle followed by periodic polling. Only TLOG XML and SHIFT/EOD XML/JSON are persisted as business observations. ACK, REJ and PRICELIST files receive a `NEEDS_REVIEW` status explaining that their workflows are deferred. Unchanged files are skipped using `source_artifact` and the corresponding persisted observation state. TLOG calculations are created only when missing and never overwritten by the automatic worker. Stop it with Ctrl+C to stop accepting new files and drain the active operation before closing the pool.

Run or inspect migrations from the repository root:

```sh
pnpm --filter @brightleaf/api migrate
pnpm --filter @brightleaf/api migrate:status
```

These commands require valid database credentials in `.env`. Migration creation in the repository does not mean it has already been applied to a PostgreSQL database.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development`, `test`, or `production`; defaults to development. |
| `API_PORT` | Express listener port; defaults to 4000. |
| `DATABASE_URL` | Development/production PostgreSQL URL. |
| `TEST_DATABASE_URL` | Separate test PostgreSQL URL, required when `NODE_ENV=test`. |
| `CORS_ORIGINS` | Comma-separated exact HTTP/HTTPS origins. |
| `LOG_LEVEL` | `debug`, `info`, `warn`, or `error`. |
| `WORKER_NAME` | Safe worker label for logs; defaults to `brightleaf-worker`. |
| `CONNECTOR_OUTBOX_DIRECTORY` | Worker OUTBOX directory; defaults to `../../data/source/outbox` from the worker package directory. |
| `CONNECTOR_MASTER_DIRECTORY` | Store/device/staff CSV directory; defaults to `../../data/source/master`. |
| `CONNECTOR_POLL_INTERVAL_MS` | Worker scan interval in milliseconds; defaults to `60000`. |
| `CONNECTOR_MAX_RETRY_ATTEMPTS` | Bounded retries after a transient read/database failure; defaults to `3` retries. |
| `CONNECTOR_RETRY_DELAY_MS` | Linear delay base between retries; defaults to `1000` milliseconds. |
| `CONNECTOR_BATCH_PROCESSING_LIMIT` | Maximum outstanding files selected in one cycle; defaults to `100`. |
| `WORKER_SHUTDOWN_TIMEOUT_MS` | Target wait before a safe-drain warning and PostgreSQL statement timeout; defaults to `15000` milliseconds. |
| `WEB_PORT` | Existing frontend development setting; not consumed by the API or worker. |

`.env.example` contains placeholders only. Keep `.env` private and never commit actual passwords or API keys. PostgreSQL URL credentials must be URL-encoded if they contain reserved characters.

## API endpoints

Responses use `{ "success": boolean, "data": object | null, "error": object | null }`.

### `GET /api/health`

Returns `apiStatus`, `databaseConnectivity`, and the current ISO server timestamp. A database outage returns 503 and a safe `DATABASE_UNAVAILABLE` error.

### `GET /api/version`

Returns the application name (`Brightleaf Market`) and API version (`0.1.0`).

There are no authentication requirements. The Connector file, summary, and Dashboard endpoints below are read-only; reconciliation calculations, price workflows, and AI features remain outside scope.

### `GET /api/connector/files`

Returns file-level records from `source_artifact`, excluding master CSV snapshots. Optional query parameters are `storeId`, `status`, `category`, `businessDate`, `search`, `limit` (1–200) and `offset`. The response contains `files`, `pagination` and status `summary` in the standard envelope.

### `GET /api/connector/files/:artifactId`

Returns one source-artifact metadata record or a safe 404 response. Both Connector routes use parameterized read-only SQL and validated input. They do not return source file bytes or absolute filesystem paths.

### SHIFT/EOD summary endpoints

`GET /api/connector/shifts` and `GET /api/connector/eod` return paginated persisted source summaries and accept store/date filters. `GET /api/connector/shifts/:reportId` and `GET /api/connector/eod/:reportId` return a report's normalized child totals and source payload/provenance. These are source-reported values; the endpoints do not calculate reconciliation differences.

### Dashboard endpoint (Phase 13)

`GET /api/dashboard?businessDate=YYYY-MM-DD&storeId=BL01` returns Dashboard data for the selected business date. `storeId` is optional; omit it to include both stores. The endpoint is read-only and uses parameterized SQL. It returns sales, transaction counts, cash tenders, per-store source coverage, source-artifact processing counts, review-required transactions, and attention items with source file names.

Sales, transaction counts, and cash come from included `transaction_calculation` rows and their transaction tenders when TLOG observations are available. Persisted `NEEDS_REVIEW` calculations are included only when their stored `included_in_sales` flag is true; their count is disclosed separately. Cash uses the tender `amount` applied to the transaction, which is net of change and negative for refunds. If no TLOG file is recorded and exactly one EOD report exists, the Dashboard uses its hub-reported net sales, transaction count, and cash tender total, labeling them as EOD-reported. If a source value is absent or ambiguous, the API returns `null`; it does not substitute zero. Multiple EOD reports for one store/date are not combined.

PostgreSQL `NUMERIC` values are selected as text and remain decimal strings in the API response. The Dashboard does not recalculate tax or perform reconciliation comparisons. File-status counts come from non-master `source_artifact` records for the selected store(s), independent of the business-date filter; the current deferred ACK/REJ/PRICELIST records are counted separately from other review files and surfaced in attention items. The endpoint reads `store`, `source_artifact`, `transaction_observation`, `transaction_calculation`, `transaction_tender`, `eod_report_observation`, and `eod_tender_total`. It requires no migration.

## Local development

Install from the repository root and prepare local settings:

```sh
pnpm install
cp .env.example .env
```

Replace the database placeholders with a local PostgreSQL role/database. Start only the API or worker:

```sh
pnpm --filter @brightleaf/api dev
pnpm --filter @brightleaf/worker dev
```

The API validates database access before listening. The worker requires PostgreSQL and configured input directories; starting it begins master-data bootstrap and automatic supported-file processing. `pnpm dev` starts all workspace dev processes through Turborepo.

Price List Management writes generated ChangeFiles only to `BRIGHTLEAF_INBOX_DIR` (default `data/runtime/inbox`). Keep this separate from the read-only assignment files under `data/source`. Copy the placeholder setting from `.env.example` when configuring a local environment.

Run checks:

```sh
pnpm --filter @brightleaf/api lint
pnpm --filter @brightleaf/api typecheck
pnpm --filter @brightleaf/api build
pnpm --filter @brightleaf/api test
pnpm --filter @brightleaf/worker lint
pnpm --filter @brightleaf/worker typecheck
pnpm --filter @brightleaf/worker build
```

Unit/API tests use Node's built-in test runner. PostgreSQL connection, migration, and idempotency integration tests are skipped unless `TEST_DATABASE_URL` is provided.

## Phase 12 verification snapshot

The integrated worker was run against local `brightleaf_dev` after verifying database identity. It discovered 150 files: 60 TLOG, 56 SHIFT, 28 EOD, 3 ACK, 1 REJ and 2 PRICELIST. All 144 supported files were recognized as already persisted and were not duplicated. The six ACK/REJ/PRICELIST files were marked `NEEDS_REVIEW` with a Phase 12 deferred-work explanation. The TLOG calculation, SHIFT/EOD summary and child-table fingerprints were identical before and after the run. The 150-file OUTBOX SHA-256 manifest also remained identical. No migration was required or applied for Phase 12.
