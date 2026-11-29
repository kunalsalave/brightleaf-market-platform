# Dataset audit

Audit date: 2026-11-24  
Source root: `data/source/`  
Method: read-only inventory; parsed every XML and JSON outbox file; inspected CSV rows, complete `spec/exchange-format.md`, and all six invoice documents. Image and rasterized invoice values were read visually. No source files were edited. `inbox/` was created if absent and is empty.

## Inventory (observed)

| Category | Files / records |
| --- | ---: |
| TLOG | 60 files; 1,876 raw transaction/event records, 1,872 distinct `(store, seq)` keys |
| SHIFT | 56 files |
| EOD | 28 files |
| ACK | 3 files |
| REJ | 1 file |
| PRICELIST | 2 files |
| Master CSV | 3 files: stores (2 rows), devices (6), staff (6) |
| Business accounts | 1 CSV, 6 rows |
| Invoices | 6 files: 4 PDFs and 2 JPGs |
| Specification | 1 file: `spec/exchange-format.md`, revision 2.1-r7 |
| Inbox | Directory exists; 0 files |

The source tree also contains its README and `.gitkeep`. Outbox totals 150 files: 123 XML and 27 JSON. Both formats parse successfully. There are no duplicate outbox file byte hashes. All 60 TLOG `recordCount` values agree with their direct record counts. The TLOG sequences have four repeated IDs across two files; they are not duplicate whole files.

## Coverage and completeness

SHIFT and EOD cover both stores for each of 14 business dates, 2026-10-01 through 2026-10-14. TLOG coverage is incomplete: BL01 has seven batches per day Oct 1–8 and four batches Oct 9; it has no TLOG Oct 10–14. No BL02 TLOG is present. Thus 1,872 distinct events cover only BL01 Oct 1–9, despite summaries for 28 store-days. This prevents transaction-level validation of 19 store-days (14 BL02 days and 5 BL01 days).

All source transaction rows are BL01. Observed event/status counts before deduplication: SALE/COMPLETED 1,809; REFUND/COMPLETED 12; SALE/CANCELLED 10; CASH_DROP/COMPLETED 31; NO_SALE/COMPLETED 14. After deduplicating by the specification's store-scoped sequence key: 1,807 completed sales, 12 refunds, 10 cancelled sales, 29 cash-drop events and 14 no-sales. Of the 29 unique cash drops, 26 have status OK and 3 CANCELLED.

## Integrity and reference findings

### Master and account CSV rows

- Stores: BL01 Riverside Market, 1420 River St, Lakeport OR; BL02 Old Town, 88 Mill Ave, Lakeport OR. Both rows specify `America/Los_Angeles`.
- Devices: BL01 R1/R2 are COUNTER; BL01 K1/K2 are SELF_CHECKOUT; BL02 R1 is COUNTER; BL02 K1 is SELF_CHECKOUT.
- Staff: BL01 201 Ana Ruiz (shift lead), 202 Marcus Bell (cashier), 203 Priya Nair (lead), 204 Tom Becker (cashier); BL02 301 Leo Park (lead), 302 Grace Owusu (cashier).
- Business accounts: BA-0001 Riverside Dental Clinic (BL01, $500, NET30, ACTIVE); BA-0002 Lakeport Realty Group (BL01, $750, NET30, ACTIVE); BA-0003 Northside Yoga Studio (BL01, $300, NET15, ACTIVE); BA-0004 Kim & Ortega Law Office (BL02, $600, NET30, ACTIVE); BA-0005 Old Town Bike Repair (BL02, $250, NET15, ACTIVE); BA-0006 Harbor View Architects (BL01, $400, NET30, SUSPENDED).

- Four sequence IDs repeat between `TLOG_BL01_000032.xml` and `TLOG_BL01_000033.xml`: 101023–101026. The Phase 02 inspection reported 101026 as conflicting; direct XML reinspection during transaction implementation found the payloads for all four repeated sequences identical. The repeated sequences still violate the spec's per-store uniqueness statement and should remain auditable. Do not deduplicate by amount alone.
- Device `R9` is absent from `master/devices.csv` but referenced by two events, sequences 101568 and 101571, in `TLOG_BL01_000050.xml`. Both use known staff 202. Other observed store, staff, account, department and tax-group references resolve to the supplied masters/catalog.
- Current PRICELIST exports do not contain item keys `200000001513/000` (79 TLOG line occurrences; “Hot Apple Cider 12oz”) or `200000001506/000` (54; “Pumpkin Spice Latte”). Because exports are dated Oct 14 and the transactions Oct 1–9, this is an unmatched historical transaction-to-current-catalog reference, not proof the sale was invalid.
- `BA-0006` is marked SUSPENDED in the supplied account snapshot but is charged $58.20 by completed transaction 101405 in `TLOG_BL01_000045.xml` on Oct 7. There is no effective-date/status history, so this is a review flag, not a proven policy breach.
- All six PRICELIST exports' item keys are unique within their store. No repeated outbox file hashes were found.

## Transaction arithmetic and summary comparison

All XML line amounts equal quantity × unit price rounded half-up to cents. Tax by transaction and tax group also matches the listed rates (T0 0%, T1 8%, T2 9.5%) using half-up cent rounding. Completed transaction totals and tender sums reconcile in the parsed data. This validates arithmetic for available TLOG only; it does not cure missing coverage. The earlier conflict claim for duplicate sequence 101026 was not reproduced in the inspected source XML.

After de-duplicating by `(store, seq)`, TLOG-derived EOD comparisons:

| BL01 date | Transactions | Net | Tax | Gift loads | Derived grand total | EOD result |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Oct 1 | 214 | $2,495.14 | $165.83 | $50.00 | $2,710.97 | Match |
| Oct 2 | 198 | $2,319.17 | $149.76 | $125.00 | $2,593.93 | Match |
| Oct 3 | 235 | $2,711.39 | $169.47 | $200.00 | $3,080.86 | Match |
| Oct 4 | 226 | $2,743.52 | $156.07 | $200.00 | $3,099.59 | EOD grand total $3,109.59, +$10; EOD tender components sum to $3,099.59 |
| Oct 5 | 207 | $2,542.05 | $161.63 | $225.00 | $2,928.68 | Match after sequence dedup; raw duplicated TLOG overstates it |
| Oct 6 | 201 | $2,420.31 | $134.13 | $50.00 | $2,604.44 | EOD net and grand each +$6.49; tender components match TLOG |
| Oct 7 | 218 | $2,632.21 | $168.38 | $100.00 | $2,900.59 | Match |
| Oct 8 | 201 | $2,499.46 | $162.39 | $150.00 | $2,811.85 | Match |
| Oct 9 | 119 | $1,257.70 | $93.42 | $0.00 | $1,351.12 | EOD reports 205 tx; TLOG short by 86 tx, $1,105.12 net, $56.89 tax, $25 loads, $1,187.01 grand |

No TLOG is available to compare against BL02 EOD, BL01 Oct 10–14 EOD, or any of the corresponding shifts. Available shift cash totals match after sequence deduplication and counting only completed (`OK`) cash drops. The duplicates make the raw Oct 5 first-shift cash calculation appear $140.29 high; after dedup, expected and counted cash are both $359.42.

## Timing and format observations

TLOG batch sequence is contiguous 1–60. `TLOG_BL01_000035.xml` was created Oct 6 06:12:09 although its latest embedded event ended Oct 5 20:50:03 (9h22m06s earlier), a delayed-write candidate consistent with the spec's outage/recovery note. Batches 14 and 28 were created 19m43s and 14m44s after their latest event. Eighteen files have header creation time earlier than at least one embedded transaction end (maximum about 2m03s). These are chronology/clock/write-time issues; the spec gives no numeric late threshold. Filesystem modification timestamps reflect extraction and are not used as evidence of lateness.

Both price lists are dated Oct 14 22:00:05, with 88 items, 14 departments and three tax groups each. Variants observed: 000 and 001. Codes 200000001025 variants 000/001 are $4.45/$5.15 in both lists. BL01 TLOG prices for these variants change from $4.25/$4.95 through Oct 7 to $4.45/$5.15 on Oct 8–9, aligning with the BL01 applied ACK. There is no BL02 TLOG to compare.

## Invoice inspection limitations

All invoice files were opened and visually reviewed. Three PDFs expose text streams; the Sunrise Bakery PDF is rasterized. The Greenline and Valley JPEGs are scans/photos. No OCR engine was used. Scanned/transcribed values should therefore be treated as manual observations requiring human confirmation, especially handwritten or low-contrast entries. The individual invoice findings are in `docs/ai-requirements.md` and `docs/edge-cases.md`.

## Readiness

`data/source/` is ready for Phase 02 analysis: all expected data categories are present, `spec/exchange-format.md` is available, and `inbox/` exists empty. The dataset is not complete enough for whole-period/store transaction reconciliation because of the TLOG gaps documented above. Preserve originals; resolve those coverage and reference questions before treating derived reports as complete.
