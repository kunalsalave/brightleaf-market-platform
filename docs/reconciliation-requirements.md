# Reconciliation analysis

## Evidence

The available specification says summary totals are available at shift/day level and TLOG carries transaction, tax, tender, gift-card and cash-drop detail. The calculations below use inspected data only. Money is summed as exact decimal cents; repeated event sequences are treated as a separate quality condition and the published comparison uses distinct `(store, seq)` keys.

## Transaction-level invariants observed

- Every source line amount matches quantity × unit price, half-up rounded to cents.
- Every transaction/tax-group amount matches the listed group rate and transaction-level half-up rounding.
- Completed sale/refund transaction totals and tender sum agree.
- All 60 TLOG files have valid XML and matching recordCount.
- T0/T1/T2 rates from both price lists are 0%, 8% and 9.5%.

These checks establish arithmetic consistency for parsed available records; they do not establish feed completeness or resolve the conflicting duplicate payload.

## Daily TLOG-to-EOD comparison (BL01)

| Date | Distinct TLOG events | Net sales | Tax | Gift-card loads | TLOG grand | Comparison |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 2026-10-01 | 214 | $2,495.14 | $165.83 | $50.00 | $2,710.97 | EOD match |
| 2026-10-02 | 198 | $2,319.17 | $149.76 | $125.00 | $2,593.93 | EOD match |
| 2026-10-03 | 235 | $2,711.39 | $169.47 | $200.00 | $3,080.86 | EOD match |
| 2026-10-04 | 226 | $2,743.52 | $156.07 | $200.00 | $3,099.59 | EOD grand $3,109.59 (+$10); EOD component tenders sum to $3,099.59 |
| 2026-10-05 | 207 | $2,542.05 | $161.63 | $225.00 | $2,928.68 | EOD match after deduplicating repeated seqs |
| 2026-10-06 | 201 | $2,420.31 | $134.13 | $50.00 | $2,604.44 | EOD net/grand each +$6.49; tenders match |
| 2026-10-07 | 218 | $2,632.21 | $168.38 | $100.00 | $2,900.59 | EOD match |
| 2026-10-08 | 201 | $2,499.46 | $162.39 | $150.00 | $2,811.85 | EOD match |
| 2026-10-09 | 119 | $1,257.70 | $93.42 | $0.00 | $1,351.12 | EOD has 205 events and is $1,187.01 higher grand; 86-event coverage gap |

For Oct 9 the TLOG/EOD difference also decomposes to net $1,105.12, tax $56.89 and gift loads $25.00. This is consistent with missing TLOG rather than an arithmetic defect in the available 119 events, but exact missing records cannot be reconstructed.

No TLOG exists for the 14 BL02 summary days or BL01 Oct 10–14 (five days). Their EOD values cannot be independently reconciled to transactions. Do not label missing feeds as zero sales.

## Shift cash

For each available shift, calculation uses opening float + net cash tender − completed cash drops (`status=OK`) and compares with `countedCash`. All available shifts match after de-duplicating event IDs. Three of 29 unique drops are CANCELLED and excluded. On Oct 5 shift 1, duplicate batches cause raw overcount of $140.29; unique-event expected and reported cash are both $359.42. Shift comparisons outside TLOG coverage are not verifiable.

## Exceptions and disposition

1. Duplicate IDs 101023–101026 in batches 32/33 violate the unique per-store sequence requirement. An earlier analysis said 101026 differed, but direct XML reinspection found all four repeated pairs identical. Preserve occurrences; a future differing payload must be flagged for source-owner review rather than silently selected.
2. Oct 4 EOD `grandTotal` does not equal the sum of its tender components or derived TLOG total; exact $10 variance.
3. Oct 6 EOD net and grand totals are each $6.49 higher although tender components match TLOG. Preserve reported and calculated values separately.
4. Oct 9 source coverage is incomplete; EOD shows 205 transactions and TLOG has 119 distinct sequences.
5. All remaining missing store-days are unauditable at transaction level.

The specification excerpt does not state a variance tolerance, correction workflow, summary-reopening process, or duplicate resolution procedure. Values above are factual comparisons; severity and remediation policy remain open.

## Phase 14 implementation

The Reconciliation screen now reads saved records through the read-only endpoint `GET /api/reconciliation?businessDate=YYYY-MM-DD&storeId=BL01|BL02`. Omitting `storeId` returns both master stores. The implementation reuses migrations 001–004 and adds no tables or migration.

- Daily TLOG/EOD comparisons use the saved `transaction_calculation` values for `tlog-rules-v1` and the persisted `eod_report_observation` report. Net sales, tax, gift-card loads, grand total and transaction count remain separate; variances use calculated minus reported.
- TLOG/SHIFT comparisons use matching store, business date, shift and tender type. SHIFT has no compatible sales, tax or transaction-count values, so the API returns `NOT_AVAILABLE` explanations for those comparisons.
- SHIFT/EOD comparison sums the recorded shift tender amounts by type and compares them to the EOD tender rows. It does not compare counted cash to the EOD cash tender because those are different measures.
- Cash uses opening float + persisted TLOG cash tenders − completed (`OK`) TLOG cash drops. Identical transaction replays and cancelled drops are excluded. The SHIFT cash-drop summary is not added to transaction drops. Difference is counted cash minus expected cash.
- PostgreSQL `NUMERIC` values are selected as decimal text. Variance and cash arithmetic use integer cents (`BigInt`) in the API. The frontend formats monetary strings without floating-point arithmetic.
- Missing TLOG, SHIFT or EOD inputs remain unavailable. When TLOG eligible transaction count differs from the single EOD-reported count, daily TLOG/EOD differences are withheld and marked for review. Included review-required transaction amounts remain visible with their review count.
- A nonzero observed difference remains `MISMATCH` even when related source rows also require review. Exact matches with review notes remain `NEEDS_REVIEW`; unavailable comparisons are `NOT_AVAILABLE`.
- Department totals compare eligible, non-void TLOG line amounts with EOD department rows. Tax-group totals compare saved per-transaction calculated tax with the EOD tax rows. Incomplete transaction coverage withholds these variances.
- Source review details include rejected/import-review transaction rows, calculation issues, source-file errors and conflicting TLOG/SHIFT/EOD observations. The endpoint is parameterized and read-only. It does not apply migrations, write reconciliation runs, alter records, process source files, or make source files mutable. Persisted reconciliation-run tables from the design remain a future option; they are not required for this live read-only view.

The existing frontend now uses this API for filters, summaries, comparison tables, cash reconciliation, review/missing sections and the detail modal. It exposes source filenames, loading/error/retry/empty states, and does not fall back to the previous hardcoded examples.

### Live verification snapshot

Read-only requests to `brightleaf_dev` covered both stores for October 1–14, 2026 (28 store-date results). Overall status was 2 `MISMATCH` and 26 `NEEDS_REVIEW`; no store-date was marked `MATCHED` because the saved source/report observations carry review conditions. Across all returned comparison entries (including explicit unsupported-value entries), statuses were 20 `MATCHED`, 4 `MISMATCH`, 400 `NEEDS_REVIEW`, and 932 `NOT_AVAILABLE`.

The four observed mismatches were:

| Store/date | Comparison | Calculated / source total | Reported total | Difference (calculated minus reported) |
| --- | --- | ---: | ---: | ---: |
| BL01 · Oct 4 | Grand total | $3,099.59 | $3,109.59 | −$10.00 |
| BL01 · Oct 6 | Net sales | $2,420.31 | $2,426.80 | −$6.49 |
| BL01 · Oct 6 | Grand total | $2,604.44 | $2,610.93 | −$6.49 |
| BL01 · Oct 6 | Department 21 | $390.95 | $397.44 | −$6.49 |

All saved available cash-shift variances were zero after identical TLOG replay observations and cancelled drops were excluded. Oct 5, BL01 Shift 1 expected and counted cash are both $359.42. Its status stays `NEEDS_REVIEW` because related imported source/calculation records require review. For BL01 Oct 9 (119 saved eligible transactions vs 205 in EOD) and store-days without TLOG, the API withholds the transaction-based difference instead of treating missing activity as zero.

Automated API suite: 35 passed, 0 failed, 3 PostgreSQL integration tests skipped because `TEST_DATABASE_URL` was not configured. The new endpoint was separately run against `brightleaf_dev` after checking database/user identity. API and web lint, typecheck, and production builds passed. Browser checks covered the guided-tour first/return visit, store/date/status filters, modal open/close and scroll lock, desktop 1440px, tablet 768px, mobile 390px, no page-level horizontal overflow, and no console errors.
