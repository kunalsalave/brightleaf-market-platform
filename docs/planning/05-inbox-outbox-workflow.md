# INBOX and OUTBOX Workflow

## The store hub in simple terms

A **store hub** is the store-side system that exchanges files with the in-store billing system and the head-office platform. It collects store activity and writes files for the platform. It also checks supported change files sent by the platform and returns a result.

## What the folders mean

| Folder | Who writes it | Who reads it | Plain-language meaning |
| --- | --- | --- | --- |
| `outbox/` | Store hub | Head-office platform/connector | “Here are store records or the result of a request.” Includes TLOG, SHIFT, EOD, PRICELIST, ACK and REJ files. |
| `inbox/` | Head-office platform/connector | Store hub | “Please apply this supported change.” The observed change-file contract is for item price-list changes. |

The hub polls `inbox/` every 30 seconds according to the available specification. The platform's OUTBOX scan frequency is not specified. After processing an inbox file, the hub moves it to `inbox/processed/` and writes a result into OUTBOX. The source dataset's inbox is empty; no original requests are available for inspection.

## Sales and daily-summary import

1. The hub writes TLOG batches and SHIFT/EOD summaries to OUTBOX. The spec describes transaction batches about every two hours/open and at close; batch data can repeat after outage recovery.
2. The connector opens completed files for reading and records the exact filename, content digest and processing outcome.
3. It parses supported XML/JSON forms and stores each source record occurrence. TLOG's business date is authoritative; a filename or file timestamp does not replace it.
4. It resolves known store/device/staff/account/item references while preserving unknown raw values. It keeps duplicate-sequence occurrences and flags content conflicts; it does not delete a source file or silently select one conflict as canonical.
5. The dashboard and reconciliation workflows query the imported facts and summaries. Missing files are reported as missing evidence, not zero sales.

The platform must never delete, move, rename or lock files in OUTBOX. It may keep its own ingestion state and immutable source reference without changing the hub's source.

```mermaid
sequenceDiagram
    participant POS as In-store billing
    participant HUB as Store hub
    participant OUT as OUTBOX folder
    participant WORKER as Platform connector worker
    participant DB as Platform database
    participant WEB as Head-office user

    POS->>HUB: Record sales, refunds and shift activity
    HUB->>OUT: Write TLOG, SHIFT and EOD files
    WORKER->>OUT: Read completed files; leave originals in place
    WORKER->>DB: Record file occurrence and parsed observations
    WEB->>DB: Request store/date dashboard or reconciliation through API
    DB-->>WEB: Reported values, calculations and coverage status
```

The last two arrows represent the planned API/database path; the browser does not connect directly to the database.

## Price-change export

1. A pricing user selects a store item and prepares update/add/deactivate actions.
2. The platform validates supported fields. Known constraints include item code plus variant (`000` for base), positive price no greater than 999.99 to two decimals, and description no longer than 24 characters. Exact contract details remain subject to the full schema.
3. The connector writes the request first to a temporary `.tmp` file, closes it, then atomically renames it to its final inbox filename. The hub ignores `.tmp` files and polls INBOX every 30 seconds.
4. The hub reads and processes the completed change file, moves it to `inbox/processed/`, and emits an ACK or REJ to OUTBOX.
5. The connector imports the response. The UI shows overall and per-item outcomes. A PARTIAL result keeps successful and rejected items distinct.

```mermaid
sequenceDiagram
    actor PricingUser as Pricing user
    participant WEB as Head-office web app
    participant API as Express API
    participant WORKER as Connector worker
    participant IN as INBOX folder
    participant HUB as Store hub
    participant OUT as OUTBOX folder

    PricingUser->>WEB: Prepare item change for a store
    WEB->>API: Submit change request
    API->>WORKER: Queue/hand off validated request (mechanism TBD)
    WORKER->>IN: Write request.tmp, close, atomically rename
    HUB->>IN: Poll every 30 seconds; ignore .tmp; read final file
    HUB->>IN: Move processed request to processed/
    HUB->>OUT: Write ACK or REJ
    WORKER->>OUT: Read response; preserve outbox file
    WORKER->>API: Record file/item result
    API-->>WEB: Return APPLIED, PARTIAL or REJECTED details
    WEB-->>PricingUser: Show every item result and error
```

The job handoff between API and worker is not chosen in the current repository. The diagram marks it as TBD.

## ACK and REJ handling

- **ACK** reports a processed change outcome. Preserve its overall result, change/store identifiers, processed time and every item result/error where supplied.
- **PARTIAL ACK** means at least one item was applied and at least one rejected in the observed contract; it must not be represented as an all-success batch.
- **REJ** represents a whole-file rejection. The spec says no item changes are applied for a whole-file rejection.
- A repeated `changeId` may return `ALREADY_APPLIED`. The same ID appears in ACKs for both stores; uniqueness scope is unresolved, so the planned key is store-scoped only as an explicit provisional decision.
- Keep the result file and original change request provenance. The empty supplied INBOX means ACKs cannot be matched against actual request content in this dataset.

## Duplicate and file-safety rules

- Preserve OUTBOX files exactly as written. Do not clean up the hub's files as part of ingestion.
- Treat a file occurrence (path/content digest) separately from a transaction key (`store + seq`). The sample repeats sequences 101023–101026 across two TLOG files; direct XML reinspection found all four pairs identical, despite an earlier report that 101026 differed. Keep both occurrences; flag future differing payloads as conflicts.
- Use digests to recognize identical file content, but do not use a matching transaction total as proof that two different payloads are equivalent.
- Read only completed files; INBOX completion uses temporary writing followed by atomic rename as described in the spec.
- All available XML and JSON files parsed, but malformed-file recovery, retry/backoff and late-file thresholds are not fully defined. Do not invent these policies.
