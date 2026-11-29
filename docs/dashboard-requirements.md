# Business dashboard analysis

## Evidence and scope

This document analyzes the mandatory dashboard module from actual supplied records and the 2.1-r7 excerpt. It specifies no UI or business implementation. Summary data span 2 stores × 14 business dates (Oct 1–14, 2026). Transaction logs span only BL01 Oct 1–9, so every dashboard indicator must carry a source/completeness context.

## Observed master dimensions

- Stores: BL01 Riverside Market, 1420 River St, Lakeport OR; BL02 Old Town, 88 Mill Ave, Lakeport OR. Both use `America/Los_Angeles` in stores.csv.
- Six devices: BL01 R1/R2 COUNTER and K1/K2 SELF_CHECKOUT; BL02 R1 COUNTER and K1 SELF_CHECKOUT. IDs R and K align with their type in all master records.
- Six staff across the two stores; staff IDs in TLOG resolve except no observed mismatch. Device R9 is not in the device master (two TLOG references).
- Department and tax-group data come from each store's PRICELIST export. Each list has 14 departments and tax groups T0/T1/T2.

## Metrics grounded in the records/spec

The excerpt supports transaction sales, tax, gift-card loads, tender totals, shift cash summaries, EOD summaries, device/staff/department cuts, and register versus self-checkout classification from device type. A report can derive signed net sales from nonvoid completed sale/refund lines, tax from transaction group totals, and grand total with gift-card loads; cancel events are excluded. Preserve separate hub-reported summary values for comparison.

Available TLOG distinct events: 1,807 completed sales, 12 completed refunds, 10 cancelled sales, 29 cash-drop events (26 OK, 3 cancelled), and 14 no-sales. These are BL01 Oct 1–9 only. Eighty-six transaction sequence keys are missing on Oct 9 relative to EOD transaction count, and no transaction data are present for BL02 or BL01 Oct 10–14. Therefore a whole-period “sales by store” total cannot be represented as complete from TLOG alone. The EOD figures exist for those periods, but are hub-reported summaries and cannot be transaction-audited with the missing logs.

## Reconciliation indicators

Compare independently calculated transaction totals to SHIFT/EOD source totals. Eight BL01 EOD days Oct 1–8 match exactly after sequence deduplication except Oct 4 (+$10 EOD grandTotal inconsistency) and Oct 6 (EOD net/grand +$6.49 while tenders match). Oct 9 is incomplete (TLOG $1,187.01 below EOD grand). Mark all BL02 and BL01 Oct 10–14 transaction-based comparisons “not verifiable: no TLOG.” Preserve a separate status for source coverage, arithmetic match, duplicate conflict, unknown reference and summary mismatch.

## Data display cautions

- Keep repeated sequence IDs visible as duplicate occurrences. The supplied repeated pairs were found identical on direct XML reinspection; if a future pair has different payloads, surface it as a conflict instead of choosing one silently.
- Use businessDate from each transaction. File creation time is not the business date; batch 35 is a delayed-write candidate.
- Historical transaction item keys may be absent from Oct 14 PRICELIST; retain raw sold description/key and distinguish “not in current export” from “invalid.”
- Device R9 cannot be assigned to counter/self-checkout from the master. Do not infer from the letter prefix alone when a reference is absent.
- Store timezone exists in master, but XML v2 timestamps do not carry explicit offsets in the observed excerpt. The timezone conversion contract is not fully stated.
- CSV store/staff names are identity dimensions, not evidence of activity where logs are missing.

## Open questions from limited specification

The excerpt does not define dashboard KPI selection, comparison periods, cancellation/reversal reporting, missing-feed thresholds, targets, alert severity, or a late-file cutoff. These remain product decisions. No extra operational module is implied by the analysis.

## Phase 13 Dashboard integration

The Dashboard now reads `GET /api/dashboard`. The existing store and business-date selectors are sent as query filters, and the UI provides loading, error, retry, and no-data states without substituting demo values.

The API reads the persisted transaction calculations and source summaries. Included transactions marked `NEEDS_REVIEW` remain in sales totals when the stored calculation says they are included; their count is displayed so totals are not presented as fully verified. When there is no TLOG file but exactly one EOD report, the Dashboard may show the hub-reported EOD figures with an explicit source and missing-transaction-file status. When source values are absent or ambiguous, the API returns null and the UI shows “Not available,” not `$0`.

Cash collected is the signed amount of `CASH` tender applied to included sales/refunds. The exchange format defines tender `amount` as the amount applied and separately records tendered cash and change, so the applied amount is already net of change; refund tender values remain negative. Monetary values remain decimal strings in API responses. The Dashboard does not calculate tax or reconciliation differences.

File-status counts come from non-master `source_artifact` records and are not business-date filtered because the current ACK/REJ/PRICELIST artifact records have no business date. Deferred files are counted separately from other `NEEDS_REVIEW` files and surfaced as attention items. Attention items link to the existing Store Data module and include source file names where available.
