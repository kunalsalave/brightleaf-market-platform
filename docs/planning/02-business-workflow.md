# Business Workflow

## The two-store operating picture

Brightleaf Market operates two stores in the supplied master data:

- **BL01 — Riverside Market**, 1420 River St, Lakeport, Oregon.
- **BL02 — Old Town**, 88 Mill Ave, Lakeport, Oregon.

Both store records list `America/Los_Angeles`. Each store has local devices, staff, an in-store billing system and a store hub. The billing systems and hubs remain the source of retail transactions; the new platform is a head-office operations layer around their existing file exchange.

The observed masters list six devices: BL01 has counter registers R1/R2 and self-checkouts K1/K2; BL02 has counter R1 and self-checkout K1. TLOG also references device R9 twice, but R9 is not in the device master. Its type must remain unresolved until confirmed.

## Daily store activity

1. Customers purchase goods through the existing in-store system. The hub records transaction events, lines, tax groups and tenders. Refunds, voids, no-sales, cash drops and gift-card loads have distinct meanings.
2. The hub writes transaction logs (TLOG) and shift/day summaries (SHIFT/EOD) into its `outbox/`. The specification describes TLOG batches about every two hours/open and at close; it does not define a numeric late-file threshold.
3. The head-office platform reads the files as evidence. It keeps the business date from a transaction separate from file creation time, and it does not change, move, rename or lock outbox files.
4. The platform calculates transaction and cash totals using the documented rules and compares them with the hub's reported summaries. Reported and calculated figures remain separate.

The supplied data demonstrate why this matters: Oct 4 EOD grand total is $10 above its own tender component sum; Oct 6 EOD net/grand figures are $6.49 above available TLOG calculations; and Oct 9 TLOG has 119 distinct events against an EOD count of 205. BL02 TLOG and BL01 Oct 10–14 TLOG are absent. A dashboard must identify these coverage gaps rather than show missing activity as zero.

## Head-office workflow

Head-office users use the planned browser application. It calls the Express API; it does not connect directly to the database or store file shares.

### Example: morning operations review

An operations user selects BL01 and a business-date range. The dashboard shows source-feed status alongside available sales, tender, tax, gift-load, shift and EOD summaries. For BL01 Oct 9, it shows the source mismatch and incomplete TLOG coverage. For BL02 transaction detail, it reports that TLOG evidence is unavailable even though EOD summaries exist.

### Example: investigating a cash difference

A finance user opens a shift comparison, sees the opening float, net cash tenders, completed (`OK`) cash drops and counted cash, and follows each figure to its source files and transaction observations. Cancelled cash drops do not reduce expected cash. Repeated event sequences are flagged; calculations do not count a repeated source record twice without recording that decision. On the supplied Oct 5 first shift, deduplication changes a raw apparent $140.29 difference to matching expected and counted cash of $359.42.

### Example: changing an item price

A pricing user selects a store catalog snapshot and prepares a change for an item variant. The exchange contract requires item code plus variant (`000` is the base variant) and limits a price to more than zero and at most 999.99 with two decimal places. The platform writes a complete change file safely to `inbox/`; the hub later emits an ACK or REJ into `outbox/`. The user sees per-item results. A PARTIAL result is not displayed as full success. The supplied BL01 ACK for `CHG-20261008-0002` has two rejected item rows and one applied row.

The sample inbox is empty, so the exact original request values for supplied ACK/REJ files cannot be reconstructed. The time a price becomes effective is also not established by the summarized specification.

### Example: reviewing a supplier invoice

An invoice reviewer views candidate supplier, date, line and total fields with the original document reference. Deterministic arithmetic checks identify mismatches; a person verifies uncertain values. For Cascade invoice CBC-55190, displayed line subtotal plus container deposit is $333.60 while the printed total is $343.60. The system should show the $10.00 discrepancy rather than silently changing it. For Greenline, a handwritten “3 rec’d” note against four printed AA Battery cases is a possible shortage, not an automatic credit.

### Example: asking a question

A user asks a business question such as which accounts are suspended or why a date is unreconciled. The planned answer should cite source records and distinguish reported values, derived values and missing evidence. A question about BA-0006 can report its supplied current SUSPENDED status and the Oct 7 $58.20 charge, while explaining that no status history establishes eligibility on that date.

## End-to-end business flow

```mermaid
flowchart TD
    POS[Existing in-store billing system] --> HUB[Store hub]
    HUB -->|Writes transaction, shift, EOD and catalog files| OUTBOX[Store OUTBOX]
    OUTBOX -->|Read-only consumption| CONNECTOR[Hub File Connector]
    CONNECTOR -->|Parsed evidence and source status| DB[(PostgreSQL, planned)]
    DB --> API[Express API, planned]
    WEB[Head-office React application] -->|HTTPS/JSON, planned| API
    API --> DASH[Business Dashboard]
    API --> RECON[Reconciliation]
    API --> PRICE[Price List Management]
    API --> AI[AI Features]
    PRICE -->|Writes complete change file| INBOX[Store INBOX]
    INBOX -->|Hub polls and reads| HUB
    HUB -->|Writes ACK or REJ| OUTBOX
    AI -->|Optional provider call, proposed| MODEL[External AI provider]
    REVIEW[Human invoice reviewer] --> AI
```

This diagram describes the target workflow, not current running integrations. The exact transport to shared store folders, connector scheduling, worker/API job handoff and AI provider are not settled.
